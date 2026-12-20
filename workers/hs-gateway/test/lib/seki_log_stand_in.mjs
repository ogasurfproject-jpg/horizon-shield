// seki_log_stand_in.mjs: a stand-in for the Durable Object runtime under SekiLogDO (src/seki_log.js), over node:sqlite
// (Node 22.13 and later). It gives what SekiLogDO uses: state.storage.sql.exec(query, ...bindings) with toArray(),
// state.storage.transactionSync(fn) (all of fn or nothing), and a namespace with idFromName/get whose stub calls fetch on
// one instance. It sits in test/lib/ so that test/run_all.mjs does not run it as a suite.
//
// Faults for the tests: failNext(n) makes the n-th transactionSync from now fail before its commit (all it wrote is rolled
// back); down(true) makes the stub's fetch throw, as when the object cannot be reached.
import { DatabaseSync } from "node:sqlite";
import { SekiLogDO, createTables } from "../../src/seki_log.js";

export function standIn() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(q, ...b) {
      const st = db.prepare(q);
      if (/^\s*SELECT/i.test(q)) { const rows = st.all(...b); return { toArray: () => rows }; }
      st.run(...b);
      return { toArray: () => [] };
    },
  };
  createTables(sql);
  let tx = 0, failAt = 0, isDown = false;
  const storage = {
    sql,
    transactionSync(fn) {
      tx++;
      db.exec("BEGIN");
      try {
        const v = fn();
        if (failAt && tx === failAt) { failAt = 0; throw new Error("stand-in: this transaction fails before its commit"); }
        db.exec("COMMIT");
        return v;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  let inst = null;
  const ns = {
    idFromName: (n) => n,
    get: () => ({ fetch: async (u, init) => { if (isDown) throw new Error("stand-in: the object cannot be reached"); inst ||= new SekiLogDO({ storage }); return inst.fetch(new Request(u, init)); } }),
  };
  return {
    ns, db, sql,
    failNext(n = 1) { failAt = tx + n; },
    down(v) { isDown = !!v; },
    count: (where = "1=1") => Number(db.prepare("SELECT COUNT(*) AS n FROM sl_line WHERE " + where).get().n),
  };
}

// The namespace alone, for the suites that only need a log that works.
export function logNamespace() { return standIn().ns; }
