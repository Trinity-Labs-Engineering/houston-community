/** A live-looking meter fixture without any requests to the pedal services. */
export function installFocusMeterFixture() {
  const requests: string[] = [];
  (window as any).__focusMeterRequests = requests;
  const staticFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
    if (url.port === '7712' || url.port === '7713') {
      requests.push(url.href);
      return new Response(JSON.stringify({ meter: { available: true, peak_l: .25, peak_r: .5, rms_l: .1, rms_r: .2, clipped_l: false, clipped_r: false } }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return staticFetch(input, init);
  };
}
