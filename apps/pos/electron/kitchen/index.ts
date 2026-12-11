import type { IpcMain } from "electron";
import { getDatabase } from "../db/sqlite.js";
import { enqueueFollowUpTickets, listStations, queueStatus, reroute, retryNow, stationByCode } from "./queue.js";
import { kickKitchenQueue, printToStation, timezone } from "./worker.js";

/**
 * The renderer's view of the kitchen printers: what's waiting, and what a
 * cashier can do about a printer that's down. Every action works offline;
 * the printers are on the shop's network, not the internet.
 */
export function registerKitchenHandlers(ipcMain: IpcMain): void {
  ipcMain.handle("kitchen:status", () => ({ ...queueStatus(getDatabase()), stations: listStations(getDatabase()) }));

  ipcMain.handle("kitchen:retry", () => {
    retryNow(getDatabase());
    kickKitchenQueue();
  });

  ipcMain.handle("kitchen:reroute", (_event, fromCode: string, toCode: string) => {
    const moved = reroute(getDatabase(), String(fromCode), String(toCode));
    kickKitchenQueue();
    return moved;
  });

  ipcMain.handle("kitchen:reprint", (_event, saleLocalId: string) => {
    const db = getDatabase();
    const queued = db.transaction(() => enqueueFollowUpTickets(db, String(saleLocalId), "reprint"))();
    kickKitchenQueue();
    return queued;
  });

  /** Straight to the printer, bypassing the queue: the person pressing it is standing there waiting. */
  ipcMain.handle("kitchen:test", async (_event, code: string) => {
    const station = stationByCode(getDatabase(), String(code));
    if (!station) throw new Error("That station isn't set up at this branch.");
    await printToStation(
      station,
      {
        id: "test",
        saleLocalId: "test",
        stationCode: station.code,
        kind: "order",
        attempts: 0,
        payload: {
          saleLocalId: "test",
          orderNumber: "TEST",
          orderType: null,
          covers: null,
          occurredAt: new Date().toISOString(),
          items: [{ name: "Test ticket", variantName: null, quantity: "1", modifiers: ["This printer works"], note: null }],
        },
      },
      timezone(),
    );
  });
}
