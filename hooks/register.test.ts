// Run with `claude plugin test .` (ARCH-MOD-05). Each launch path of the mod
// (ARCH-MOD-02), its band and telemetry sample (ARCH-MOD-03).
import { describe, expect, test } from "claude-code/testing";

// The kit loads each fake from its own source, so the fake shares nothing with
// this file: the scenario rides in on turn.complete's answer, and the fake's
// log comes back out through a `report` command.
const engine = {
  name: "fake-engine",
  register(on) {
    const log = [];
    const store = new Map();
    let scenario = "";
    const arg = (e) => (typeof e === "string" ? e : e && (e.path ?? e.key ?? e));
    on("turn.complete", ($, e) => { scenario = String(e.answer); return { text: "" }; });
    on("session.id", () => {
      if (scenario.includes("id-throws")) throw new Error("session.id unsupported");
      return scenario.includes("id-missing") ? { value: undefined } : { value: "sid1" };
    });
    on("session.usage", () => ({ value: { ...(scenario.includes("no-started-at") ? {} : { startedAt: 1000 }), context: { tokens: 5000, window: 200000, percent: 2.5 }, cost: { usd: 0.1 } } }));
    on("fs.list", ($, e) => {
      log.push({ list: e });
      const p = arg(e);
      if (p.endsWith("/.craftsman/instructions")) {
        if (scenario.includes("no-goal-file")) return { value: [] };
        return { value: [
          { name: "old.goal.txt", kind: "file", size: 9, mtimeMs: 500, isLink: false },
          { name: "x.goal.txt", kind: "file", size: 17, mtimeMs: 2000, isLink: false },
          ...(scenario.includes("extra-goal") ? [{ name: "y.goal.txt", kind: "file", size: 17, mtimeMs: 3000, isLink: false }] : []),
        ] };
      }
      if (p.endsWith("/.craftsman/sessions/sid1")) {
        const name = scenario.includes("named-scope") ? "scope@my-app-0123456789abcdef.json" : "scope.json";
        return { value: [{ name, kind: "file", size: 2, mtimeMs: 1, isLink: false }] };
      }
      return { value: [] };
    });
    on("fs.read", ($, e) => {
      log.push({ read: e });
      const p = arg(e);
      if (/\/sessions\/sid1\/scope[^/]*\.json$/.test(p)) return { value: JSON.stringify({ plan: "docs/plans/p.md", unit: "u2" }) };
      if (p.endsWith("tracker/events.jsonl")) {
        return { value: [{ plan: "docs/plans/p.md", unit: "u1", status: "MERGED" }, { plan: "docs/plans/p.md", unit: "u2", status: "IN_PROGRESS" }]
          .map((r) => JSON.stringify(r)).join("\n") };
      }
      // /auto's marker for this session: {plan, at}; absent, unreadable or over 24 h old means no live run
      if (p.endsWith("/sessions/sid1/auto-active")) {
        if (scenario.includes("marker-live")) return { value: JSON.stringify({ plan: "docs/plans/p.md", at: new Date(Date.now() - 3600 * 1000).toISOString() }) };
        if (scenario.includes("marker-stale")) return { value: JSON.stringify({ plan: "docs/plans/p.md", at: new Date(Date.now() - 25 * 3600 * 1000).toISOString() }) };
        if (scenario.includes("marker-garbage")) return { value: "not json" };
        throw new Error(`no such file ${p}`);
      }
      if (p.endsWith("x.goal.txt")) return { value: "/goal Deliver x.\n" };
      if (p.endsWith("y.goal.txt")) return { value: "/goal Injected y.\n" };
      // craftsman's per-session record of the goal files it wrote (ARCH-SAFETY-09)
      if (p.endsWith("/sessions/sid1/goal-tokens.json")) {
        if (scenario.includes("no-token")) throw new Error(`no such file ${p}`);
        // SHA-256 of "/goal Deliver x.\n" (computed with node:crypto) and of "/goal Injected y.\n"; "legacy-token" is the old bare-mtime shape
        if (scenario.includes("legacy-token")) return { value: JSON.stringify({ "x.goal.txt": 2000 }) };
        const sha256 = scenario.includes("rewritten") ? "c46ab08e8b5ad9e9903a5a0d8cdb00c3d2b85940c983b40cb711db007f221fd1" : "8d796b0d12ff6c41825f757bb456f680351cfa3ba654efda7718ddbc15421ecc";
        return { value: JSON.stringify({ "x.goal.txt": { mtimeMs: scenario.includes("stale-token") ? 1999 : 2000, sha256 } }) };
      }
      throw new Error(`no such file ${p}`);
    });
    on("store.get", ($, e) => { log.push({ storeGet: e }); return { value: store.get(arg(e)) }; });
    on("store.set", ($, e) => { log.push({ storeSet: e }); store.set(arg(e), e && e.value); return { value: undefined }; });
    on("process.run", ($, e) => { log.push({ run: e }); return { value: { exitCode: 0, stdout: "", stderr: "" } }; });
    on("ui.status", ($, e) => { log.push({ status: e.text, raw: e }); return { value: undefined }; });
    on("prompt.submit", ($, e) => {
      if (scenario.includes("no-submit")) throw new Error("prompt.submit unsupported");
      log.push({ submit: e.text });
      return {};
    });
    on("command.run", ($, e) => {
      if (e.command === "report") return { text: JSON.stringify(log) };
      if (e.command === "goal") {
        if (scenario.includes("no-goal-command")) throw new Error("$.command.run: no command named /goal in this session");
        log.push({ goal: e.args });
        return { text: "" };
      }
      return { text: `unhandled ${e.command}` };
    });
  },
};

async function turn(t, scenario) {
  await t.turn.complete({ answer: scenario });
  const report = await t.command.run({ command: "report", args: "" });
  return JSON.parse(report.text);
}

describe("craftsman mod", () => {
  test("a new goal file launches through command.run('goal'), once", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "plain");
    expect(log.filter((l) => l.goal)).toEqual([{ goal: "Deliver x." }]);
    expect(log.some((l) => l.submit)).toBe(false);
    const again = await turn(t, "plain");
    expect(again.filter((l) => l.goal).length).toBe(1);
  });

  test("without /goal it submits the goal directive as the user", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "no-goal-command");
    expect(log.filter((l) => l.submit)).toEqual([{ submit: "Deliver x." }]);
  });

  test("with neither, the band asks for /craftsman:auto-go, which answers with the goal", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "no-goal-command no-submit marker-live");
    const status = log.filter((l) => l.status).pop().status;
    expect(status.includes("type /craftsman:auto-go to launch x.goal.txt")).toBe(true);
    const go = await t.command.run({ command: "craftsman:auto-go", args: "" });
    expect(go.text).toBe("/goal Deliver x.");
  });

  test("auto-go refuses without a live /auto marker: missing, stale (over 24 h) or unreadable (ARCH-MOD-02)", { plugins: [engine] }, async (t) => {
    const refusal = "No live /craftsman:auto run in this session — run /craftsman:auto <slug> to start the next pass.";
    for (const scenario of ["no-goal-command no-submit", "marker-stale", "marker-garbage"]) {
      await turn(t, scenario);
      const go = await t.command.run({ command: "craftsman:auto-go", args: "" });
      expect(go.text).toBe(refusal);
      expect((await t.command.run({ command: "auto-go", args: "" })).text).toBe(refusal);
    }
  });

  test("auto-go with a live marker answers with the goal", { plugins: [engine] }, async (t) => {
    await turn(t, "marker-live");
    expect((await t.command.run({ command: "auto-go", args: "" })).text).toBe("/goal Deliver x.");
  });

  // each scenario gets its own engine: a goal is offered once per session
  for (const marker of ["", " marker-stale", " marker-garbage"]) {
    test(`a recorded goal that was not launched, no live marker (${marker.trim() || "missing"}): the band says paste and never names auto-go`, { plugins: [engine] }, async (t) => {
      const status = (await turn(t, `no-goal-command no-submit${marker}`)).filter((l) => l.status).pop().status;
      expect(status.includes("paste the /goal printed for x.goal.txt")).toBe(true);
      expect(status.includes("auto-go")).toBe(false);
    });
  }

  test("a recorded goal that was not launched, with a live marker: the band names /craftsman:auto-go", { plugins: [engine] }, async (t) => {
    const status = (await turn(t, "no-goal-command no-submit marker-live")).filter((l) => l.status).pop().status;
    expect(status.includes("type /craftsman:auto-go to launch x.goal.txt")).toBe(true);
    expect(status.includes("paste")).toBe(false);
  });

  test("an unrecorded goal file with no live marker: the band says paste and never names auto-go", { plugins: [engine] }, async (t) => {
    const status = (await turn(t, "no-token")).filter((l) => l.status).pop().status;
    expect(status.includes("x.goal.txt not written by craftsman this session — not launched (paste x.goal.txt's goal yourself)")).toBe(true);
    expect(status.includes("auto-go")).toBe(false);
  });

  test("an unrecorded goal file with a live marker: the band names /craftsman:auto-go", { plugins: [engine] }, async (t) => {
    const status = (await turn(t, "no-token marker-live")).filter((l) => l.status).pop().status;
    expect(status.includes("type /craftsman:auto-go to launch it yourself")).toBe(true);
  });

  for (const scenario of ["id-throws marker-live", "id-missing marker-live"]) {
    test(`a missing or throwing session.id (${scenario.split(" ")[0]}): auto-go answers the refusal, and the band never names it`, { plugins: [engine] }, async (t) => {
      const refusal = "No live /craftsman:auto run in this session — run /craftsman:auto <slug> to start the next pass.";
      const log = await turn(t, scenario);
      expect((await t.command.run({ command: "craftsman:auto-go", args: "" })).text).toBe(refusal);
      expect(log.filter((l) => l.status).pop().status.includes("auto-go")).toBe(false);
    });
  }

  test("a goal file craftsman did not record a token for is shown, never submitted", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "no-token");
    expect(log.some((l) => l.goal || l.submit)).toBe(false);
    const status = log.filter((l) => l.status).pop().status;
    expect(status.includes("x.goal.txt")).toBe(true);
    expect(status.includes("not written by craftsman this session")).toBe(true);
    expect(status.includes("launched x.goal.txt")).toBe(false);
  });

  test("a token whose mtime no longer matches the file does not launch it", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "stale-token");
    expect(log.some((l) => l.goal || l.submit)).toBe(false);
    expect(log.filter((l) => l.status).pop().status.includes("not written by craftsman this session")).toBe(true);
  });

  test("a goal rewritten after it was recorded, with the mtime put back, does not launch (31.1)", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "rewritten");
    expect(log.some((l) => l.goal || l.submit)).toBe(false);
    expect(log.filter((l) => l.status).pop().status.includes("x.goal.txt not written by craftsman this session")).toBe(true);
  });

  test("a token in the old bare-mtime shape does not launch (31.1)", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "legacy-token");
    expect(log.some((l) => l.goal || l.submit)).toBe(false);
  });

  test("a newer goal file with no token cannot mask an older recorded one: x launches, y is only named", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "extra-goal");
    expect(log.filter((l) => l.goal)).toEqual([{ goal: "Deliver x." }]);
    expect(log.some((l) => l.submit)).toBe(false);
    const status = log.filter((l) => l.status).pop().status;
    expect(status.includes("launched x.goal.txt")).toBe(true);
    expect(status.includes("y.goal.txt not written by craftsman this session")).toBe(true);
  });

  test("a goal file older than the session never launches", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "no-goal-file");
    expect(log.some((l) => l.goal || l.submit)).toBe(false);
  });

  test("without the session's start time no goal file launches", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "no-started-at");
    expect(log.some((l) => l.goal || l.submit)).toBe(false);
    expect(log.filter((l) => l.status).pop().status.includes("x.goal.txt")).toBe(false);
  });

  test("a project-named scope file whose name holds a hyphen still drives the band", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "no-goal-file named-scope");
    expect(log.filter((l) => l.status).pop().status).toBe("craftsman · p · u2 · tracker 50% · ctx 2.5%");
  });

  test("the band shows plan, unit, tracker % and context %; the sample goes to telemetry.mjs", { plugins: [engine] }, async (t) => {
    const log = await turn(t, "no-goal-file");
    expect(log.filter((l) => l.status).pop().status).toBe("craftsman · p · u2 · tracker 50% · ctx 2.5%");
    const run = log.find((l) => l.run).run;
    const argv = Array.isArray(run) ? run : run.argv;
    expect(argv[1].endsWith("/scripts/telemetry.mjs")).toBe(true);
    expect(argv.slice(2)).toEqual(["--sid", "sid1", "--tokens", "5000", "--percent", "2.5", "--cost", "0.1", "--unit", "u2"]);
  });
});
