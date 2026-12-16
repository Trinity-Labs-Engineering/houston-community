'''models/pedals/rpc/rpc.py - A file containing basic RPC socket functionality
NOTE - This code does the same job as https://gist.github.com/brummer10/ee0f3a523a510199f247668b1e39cee2
Although it is modified slightly for our use case
'''
from itertools import count
from json import dumps, loads
from os import environ
from socket import socket
from threading import Lock, RLock
from typing import Any
PORT = 7000 # Port number for comms with Guitarix
RPC_TIMEOUT_SECONDS = max(0.1, float(environ.get("PYTARIX_RPC_TIMEOUT_SECONDS", "1.0")))
RPC_MAX_MESSAGE_BYTES = max(1024, int(environ.get("PYTARIX_RPC_MAX_MESSAGE_BYTES", str(4 * 1024 * 1024))))
RPC_MAX_DEFERRED_RESULTS = max(1, int(environ.get("PYTARIX_RPC_MAX_DEFERRED_RESULTS", "128")))

# TODO - Remove for production
GLOBAL_LOGS = environ.get("PYTARIX_RPC_DEBUG", "0") == "1"
def debug_log(s: str):
    '''Debug printing TODO - Remove for production'''
    if GLOBAL_LOGS:
        print(s)


class RpcTransportError(ConnectionError):
    '''The Guitarix socket closed or failed before a transaction completed.'''


class RpcProtocolError(ValueError):
    '''Guitarix returned an invalid or unbounded JSON-RPC message.'''


class RpcRemoteError(RuntimeError):
    '''Guitarix returned a valid JSON-RPC error response.'''

    def __init__(self, error: Any, request_id: Any = None) -> None:
        self.error = error
        self.request_id = request_id
        if isinstance(error, dict):
            code = error.get("code")
            message = str(error.get("message") or "Guitarix RPC request failed")
            detail = f" ({code})" if code is not None else ""
            super().__init__(f"{message}{detail}")
        else:
            super().__init__(str(error or "Guitarix RPC request failed"))


class RpcNotification:
    '''Notification Class'''
    def __init__(self, method: str, params: list):
        '''Initialiser'''
        self.method = method # RPC method / command used
        self.params = params # Parameter list (e.g. [paramName, paramValue])
class RpcResult:
    '''Result Class'''
    def __init__(self, id, result):
        '''Initialiser - TODO Unsure on typing'''
        self.id = id # ID for the result
        self.result = result # Result itself
class RpcSocket:
    '''Socket Class'''
    def __init__(self, address=("localhost", PORT), timeout_seconds: float = RPC_TIMEOUT_SECONDS):
        '''Initialiser - Set address to localhost:PORT '''
        self.s = socket() # Define the socket
        try:
            self.s.settimeout(max(0.1, float(timeout_seconds)))
            self.s.connect(address) # Connect to localhost:PORT
        except Exception:
            self.s.close()
            raise
        # Keep bytes until a complete line is available so a multi-byte UTF-8
        # character split across recv() calls is decoded exactly once.
        self.buf = b"" # Initialise message buffer
        self._request_ids = count(1)
        self._id_lock = Lock()
        self._send_lock = Lock()
        self._receive_lock = Lock()
        self._transaction_lock = RLock()
        self._deferred_results: dict[Any, RpcResult | RpcRemoteError] = {}

    def send(self, method: str, id=None, params=None):
        '''Sends message to Guitarix'''
        if params is None:
            params = [] # Initialise parameters as Empty list if None
        d = dict(jsonrpc="2.0", method=method, params=params) # Create json message as dict
        if id is not None:
            d["id"] = id
        payload = (dumps(d) + "\n").encode("utf-8")
        with self._send_lock:
            try:
                self.s.sendall(payload)
            except (OSError, TimeoutError) as exc:
                raise RpcTransportError("Guitarix RPC send failed") from exc
        return id

    def _next_request_id(self) -> int:
        with self._id_lock:
            return next(self._request_ids)

    def call(self, method: str, params=None):
        '''Call method (send wrapper for some reason)'''
        if params is None:
            params = []
        request_id = self._next_request_id()
        self.send(method=method, id=request_id, params=params)
        return request_id

    def notify(self, method: str, params=None):
        '''Notify method (near-identical to call)'''
        if params is None:
            params = []
        self.send(method=method, params=params)

    def _receive_one(self):
        '''Receive and decode one newline-delimited JSON-RPC message.'''
        while b"\n" not in self.buf:
            try:
                chunk = self.s.recv(10000)
            except (OSError, TimeoutError) as exc:
                raise RpcTransportError("Guitarix RPC receive failed") from exc
            if not chunk:
                raise RpcTransportError("Guitarix RPC connection closed before a response arrived")
            self.buf += chunk
            if len(self.buf) > RPC_MAX_MESSAGE_BYTES:
                raise RpcProtocolError(
                    f"Guitarix RPC message exceeded {RPC_MAX_MESSAGE_BYTES} bytes"
                )

        line, _, self.buf = self.buf.partition(b"\n")
        try:
            st = line.decode("utf-8")
            d = loads(st)
        except (UnicodeDecodeError, ValueError) as exc:
            debug_log(f"{exc} {line!r}")
            raise RpcProtocolError("Guitarix returned malformed JSON-RPC data") from exc
        if not isinstance(d, dict):
            raise RpcProtocolError("Guitarix JSON-RPC response must be an object")
        if "error" in d: # Check for error response
            debug_log(f"RPC Error: {d['error']}") # Log error
            return RpcRemoteError(d["error"], d.get("id"))
        if "params" in d:
            method = d.get("method")
            params = d.get("params")
            if not isinstance(method, str) or not isinstance(params, list):
                raise RpcProtocolError("Invalid Guitarix JSON-RPC notification")
            return RpcNotification(method, params)
        elif "result" in d:
            if "id" not in d:
                raise RpcProtocolError("Guitarix JSON-RPC result is missing an id")
            return RpcResult(d["id"], d["result"])
        else:
            raise RpcProtocolError(f"Invalid Guitarix JSON-RPC response: {d}")

    def receive(self, expected_id: Any = None):
        '''Receive one message, optionally waiting for a specific request id.'''
        with self._receive_lock:
            if expected_id is not None and expected_id in self._deferred_results:
                deferred = self._deferred_results.pop(expected_id)
                if isinstance(deferred, RpcRemoteError):
                    raise deferred
                return deferred
            while True:
                result = self._receive_one()
                if expected_id is None:
                    if isinstance(result, RpcRemoteError):
                        raise result
                    return result
                if isinstance(result, (RpcResult, RpcRemoteError)):
                    response_id = result.id if isinstance(result, RpcResult) else result.request_id
                    if response_id == expected_id or response_id is None:
                        if isinstance(result, RpcRemoteError):
                            raise result
                        return result
                    if len(self._deferred_results) >= RPC_MAX_DEFERRED_RESULTS:
                        raise RpcProtocolError("Too many out-of-order Guitarix RPC responses")
                    self._deferred_results[response_id] = result
                    continue
                # Notifications can arrive between a request and its response.
                # They are consumed by the dedicated listen socket elsewhere.

    def request(self, method: str, params=None, *, timeout_seconds: float | None = None):
        '''Perform one serialised request/response transaction.'''
        with self._transaction_lock:
            previous_timeout = None
            if timeout_seconds is not None:
                gettimeout = getattr(self.s, "gettimeout", None)
                if callable(gettimeout):
                    previous_timeout = gettimeout()
                self.s.settimeout(max(0.1, float(timeout_seconds)))
            try:
                request_id = self.call(method, params)
                return self.receive(expected_id=request_id)
            finally:
                if timeout_seconds is not None and previous_timeout is not None:
                    self.s.settimeout(previous_timeout)
