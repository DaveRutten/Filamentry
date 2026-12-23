import { loadConfig } from "./config.js";
import { KeyService } from "./crypto/keystate.js";
import { openDatabase } from "./db/index.js";
import { Repo } from "./db/repo.js";
import { BambuService } from "./bambu/service.js";
import { buildApp, createBambuCloud } from "./http/app.js";
import { createLogger } from "./logger.js";
import { PrinterService } from "./printers/service.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);

  let handle;
  try {
    handle = openDatabase(config.databaseUrl);
  } catch (e) {
    logger.fatal((e as Error).message);
    process.exit(1);
  }
  const repo = new Repo(handle.db);
  const keys = new KeyService(repo, config.keyDir);
  keys.init();
  logger.info({ state: keys.state, dataDir: config.dataDir, keyDir: config.keyDir, database: handle.scheme }, "Filamentry starting");

  const printers = new PrinterService(repo, keys);
  const bambu = new BambuService(repo, keys, createBambuCloud(logger), printers);
  const app = buildApp({ config, logger, keys, repo, db: handle, printers, bambu });

  const stop = async () => {
    printers.shutdown();
    await app.close();
    handle.close();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  await app.listen({ port: config.port, host: config.host });
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
