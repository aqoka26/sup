import { createApp, loadConfig } from './app.js';

try {
  process.loadEnvFile?.();
} catch {
  // .env is optional: in production variables come from the hosting environment.
}

const config = loadConfig();
const port = Number(process.env.PORT) || 8080;

createApp(config).listen(port, () => {
  console.log(`SUP API слушает порт ${port} (модель ${config.geminiModel}, auth=${config.requireAuth})`);
});
