"""Read-only harmoniser indicators on an isolated, bounded RPC connection."""
from models.objects.base.lib.pytarix.models.pedals.rpc.rpc import RpcSocket


def read_harmoniser_status(port: int, plugin_id: str) -> dict:
    socket = None
    try:
        # Never acquire the control socket or start/activate Guitarix for meters.
        socket = RpcSocket(address=("localhost", port), timeout_seconds=0.1)
        result = socket.request("harmoniser_status", [plugin_id]).result
        if not isinstance(result, dict):
            raise ValueError("Invalid harmoniser status")
        for key in ("active", "locked", "outOfKey"):
            if result.get(key) not in (0, 1):
                raise ValueError("Invalid harmoniser indicator")
        generation = result.get("generation")
        if type(generation) is not int or not 0 <= generation < (1 << 26):
            raise ValueError("Invalid harmoniser generation")
        return {"available": True, "active": bool(result["active"]),
                "locked": bool(result["active"] and result["locked"]),
                "outOfKey": bool(result["active"] and result["outOfKey"]),
                "generation": generation}
    except Exception:
        return {"available": False, "active": False, "locked": False, "outOfKey": False}
    finally:
        if socket is not None:
            socket.s.close()
