/* FadeWave — Freebuff Sites giriş noktası.
   Uygulama tamamen statiktir; Worker yalnızca statik dosyaları servis eder. */
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
