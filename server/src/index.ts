import { loadConfig } from "./config.js";
import { KeyService } from "./crypto/keystate.js";
import { openDatabase } from "./db/index.js";
import { Repo } from "./db/repo.js";
import { BambuService } from "./bambu/service.js";
import { buildApp, createBambuCloud } from "./http/app.js";
import { createLogger } from "./logger.js";
import { InventoryService } from "./inventory/service.js";
import { UsageService } from "./usage/index.js";
import { PrinterService } from "./printers/service.js";
import { NotificationService } from "./notifications/service.js";
import { PrinterWatch } from "./notifications/printers.js";
import { PrefsService } from "./prefs/service.js";
import { CatalogService } from "./catalog/service.js";
import { ImportService } from "./imports/service.js";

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
  const inventory = new InventoryService(repo, printers);
  const prefs = new PrefsService(repo);
  const notifications = new NotificationService(repo, prefs);
  const watch = new PrinterWatch(printers, repo, notifications);
  const usage = new UsageService(repo, printers, inventory, bambu, { logger, notifier: notifications });
  const catalog = new CatalogService(config.dataDir);
  const imports = new ImportService(repo, inventory, catalog, undefined, undefined, notifications);
  const app = buildApp({ config, logger, keys, repo, db: handle, printers, bambu, inventory, usage, notifications, prefs, catalog, imports });

  const stop = async () => {
    usage.stop();
    watch.stop();
    printers.shutdown();
    await app.close();
    handle.close();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  await app.listen({ port: config.port, host: config.host });
  // Follow the printers that were connected before the restart. Locked installations do this after unlocking.
  usage.start();
  watch.start();
  printers.autoConnectAll();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
