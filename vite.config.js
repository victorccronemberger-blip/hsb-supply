import { defineConfig } from "vite";
export default defineConfig({
  publicDir: false,
  server: {
    proxy: {
      "/api": "http://127.0.0.1:31853",
      "/login": "http://127.0.0.1:31853",
      "/logout": "http://127.0.0.1:31853",
      "/operacao": "http://127.0.0.1:31852",
      "/assets": "http://127.0.0.1:31852",
    },
  },
  build: { target: "es2020" },
});
