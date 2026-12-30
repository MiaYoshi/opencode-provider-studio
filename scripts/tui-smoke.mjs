import assert from "node:assert/strict"
import { createElement, insertNode, testRender, useRenderer } from "@opentui/solid"
import { createSignal } from "solid-js/dist/solid.js"
import { formatKeySequence } from "@opentui/keymap/extras"
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui"
import { registerCommaBindings, registerEscapeClearsPendingSequence } from "@opentui/keymap/addons/opentui"
import plugin from "../dist/tui.js"

const remote = "deepseek-ai/DeepSeek-V4.1-Flash-1214"
const provider = (models = {}) => ({
  name: "",
  models,
  url: "https://example.invalid/v1",
  env: "",
  protocol: "Chat",
  format: "manual",
})
const tick = () => new Promise((resolve) => setImmediate(resolve))
async function exercise(run, { width = 68, height = 18, language = "zh", cellPixels } = {}) {
  const snapshot = {
    shortcuts: { tui: "", web: "" },
    preferences: { language, theme: "system", collapsed: false },
    version: "fixture",
    project: "demo",
    file: "demo.jsonc",
    locked: [],
    other: [],
    connected: [],
    available: ["river/one"],
    origins: {},
    protected: [],
    listOrder: { providers: ["river", "demo", "other"], models: { river: ["one", "two", "three"] } },
    library: { templates: [] },
    revision: "test",
    providers: {
      demo: provider(),
      river: provider({
        two: { disabled: true },
        one: { remote, reasoning: { supported: true } },
        three: {},
      }),
      other: provider(),
    },
  }
  let command, render, close, view, err, hold
  let mounts = 0,
    clears = 0
  const calls = [],
    removed = [],
    alerts = []
  function delay(kind) {
    let release
    const pending = new Promise((resolve) => (release = resolve))
    hold = { kind, pending }
    return () => {
      hold = undefined
      release()
    }
  }
  let layer, changed, hint
  const [pending, setPending] = createSignal([])
  const context = {
    keymap: {
      pending,
      layer: (fn) => {
        if (fn().mode === "modal") {
          modal = fn
          return
        }
        layer = fn
        command = fn().commands[0]
      },
    },
    theme: { text: { base: "#fafafa", muted: "#999999" } },
    client: {
      integration: {
        get: async () => ({
          data: {
            connections: [
              { id: "temp", label: "Temporary", method: "key", type: "credential" },
              { id: "backup", label: "Backup key", method: "key", type: "credential" },
            ],
          },
        }),
      },
      credential: { remove: async (input) => removed.push(input) },
      rpc: () => ({
        events: {
          on(event, handler) {
            assert.equal(event, "shortcuts")
            changed = handler
            return () => {
              changed = undefined
            }
          },
        },
        manage: async ({ payload }) => {
          const input = JSON.parse(payload)
          calls.push(input)
          if (input.kind === "shortcuts" && input.change) {
            assert.deepEqual(input.change.before, snapshot.shortcuts)
            snapshot.shortcuts = input.change.value
          }
          if (hold?.kind === input.kind) await hold.pending
          if (input.kind === "preferences") snapshot.preferences = input.value
          if (input.kind === "reorder") {
            if (input.pid) snapshot.listOrder.models[input.pid] = input.after
            else snapshot.listOrder.providers = input.after
          }
          if (input.kind === "save") {
            snapshot.providers = structuredClone(input.providers)
            if (input.renameModel) {
              const { pid, from, to } = input.renameModel,
                models = snapshot.providers[pid].models
              models[to] = models[from]
              delete models[from]
            }
          }
          const reply =
            {
              read: { snapshot },
              shortcuts: { shortcuts: snapshot.shortcuts },
              availability: { available: ["river/one", "river/three"] },
              discover: { models: Array.from({ length: 300 }, (_, i) => `model-${i}`) },
              catalog: {
                catalog: [
                  {
                    key: "catalog:external:test/two",
                    id: "two",
                    name: "Example",
                    source: "external:test",
                    values: { tools: true },
                  },
                ],
              },
              probe: { evidence: [{ status: "通过", detail: "ok" }] },
              archives: {
                archives: [{ id: "saved", name: "Backup 1", current: false, count: 1, models: 2 }],
              },
            }[input.kind] ?? {}
          return { payload: JSON.stringify(reply) }
        },
      }),
    },
    ui: {
      slot(claim) {
        assert.equal(claim.prepend, "prompt.footer.status")
        hint = claim.render
        return () => {
          hint = undefined
        }
      },
      toast: { show() {} },
      dialog: {
        show(fn, onClose) {
          mounts++
          render = fn
          close = onClose
        },
        clear() {
          clears++
          render = undefined
          close()
        },
        async alert({ message }) {
          alerts.push(message)
        },
      },
    },
  }
  const cleanup = plugin.setup(context)
  const providerCommands = layer().commands.filter((item) => item.palette && /provider/i.test(item.title))
  assert.deepEqual(
    providerCommands.map((item) => item.title),
    ["Provider Studio", "Provider Studio Web"],
  )
  const keys = () => layer().commands.map((command) => command.bind)
  assert.deepEqual(keys(), [false, false])
  const fromWeb = async (value) => {
    snapshot.shortcuts = value
    await changed()
  }
  const done = command.run().catch((e) => {
    err = e
  })
  let last, modal, dialogFrame
  async function frame() {
    await tick()
    if (err) throw err
    assert.ok(render, `Missing dialog: ${alerts.join(",")}`)
    assert.equal(mounts, 1, "Dialog remounted during navigation")
    assert.equal(clears, 0, "Dialog cleared before exit")
    if (render !== last) {
      await view?.dispose()
      last = render
      view = await testRender(
        () => {
          const renderer = useRenderer()
          Object.defineProperty(renderer, "resolution", {
            configurable: true,
            value: cellPixels ? { width: width * cellPixels, height: height * 20 } : null,
          })
          const overlay = createElement("box")
          overlay.alignItems = "center"
          dialogFrame = createElement("box")
          dialogFrame.width = 60
          dialogFrame.maxWidth = width - 2
          insertNode(overlay, dialogFrame)
          insertNode(dialogFrame, render())
          return overlay
        },
        { width, height },
      )
      const map = createDefaultOpenTuiKeymap(view.renderer)
      map.registerLayer({
        bindings: [
          {
            key: "escape",
            cmd: () => {
              context.ui.dialog.clear()
            },
          },
        ],
      })
      const back = modal().commands[0]
      map.registerLayer({
        priority: modal().priority,
        commands: [{ name: back.id, run: ({ event }) => back.run(undefined, event) }],
        bindings: [{ key: back.bind, cmd: back.id }],
      })
    }
    await view.renderOnce()
    const expected = Math.min(width - 2, 60 + Math.round(100 / (cellPixels ?? 14)))
    assert.equal(dialogFrame.width, expected)
    assert.ok(Math.abs(dialogFrame.x - (width - expected) / 2) <= 0.5)
    // Check the host's centering above, then measure content relative to the dialog.
    const text = view
      .captureCharFrame()
      .split("\n")
      .map((line) => line.slice(dialogFrame.x))
      .join("\n")
      .trimEnd()
    assert.ok(text.trim(), "Empty frame")
    return text
  }
  async function key(name, shift = false) {
    await frame()
    view.mockInput.pressKey(name, typeof shift === "object" ? shift : { shift })
    // Standalone Esc is disambiguated from the prefix of a terminal escape sequence.
    if (name === "ESCAPE") await new Promise((resolve) => setTimeout(resolve, 50))
    await tick()
  }
  let checkSequences = false
  async function verifySequences() {
    // Mirror the host's default parser and competing Mini clear-screen binding.
    const ui = await testRender(
      () => {
        const row = createElement("box")
        row.flexDirection = "row"
        row.gap = 2
        insertNode(row, hint({ mode: "normal", showDetails: true }))
        const location = createElement("text")
        location.content = "playground"
        insertNode(row, location)
        return row
      },
      { width: 68, height: 10 },
    )
    try {
      await ui.renderOnce()
      const idle = ui.captureCharFrame()
      assert.ok(idle.startsWith("playground"), idle)
      for (const item of [{ key: "ctrl+x", token: "leader" }, { key: "ctrl+k" }]) {
        setPending([item])
        await ui.renderOnce()
        assert.equal(ui.captureCharFrame(), idle)
      }
      setPending([])
      const map = createDefaultOpenTuiKeymap(ui.renderer)
      registerCommaBindings(map)
      registerEscapeClearsPendingSequence(map)
      const hits = []
      const { commands, priority } = layer()
      map.registerLayer({
        bindings: [
          {
            key: "ctrl+l",
            cmd: () => {
              hits.push("clear")
            },
          },
        ],
      })
      map.registerLayer({
        priority,
        commands: commands.map(({ id }) => ({
          name: id,
          run: () => {
            hits.push(id)
          },
        })),
        bindings: commands.map(({ id, bind }) => ({ key: bind, cmd: id })),
      })
      const draw = async () => {
        setPending(
          map.getPendingSequence().map((item) => ({
            key: formatKeySequence([item], { modifierAliases: { meta: "alt" } }),
            token: item.tokenName,
          })),
        )
        await ui.renderOnce()
        return ui.captureCharFrame()
      }
      for (const second of ["ESCAPE", "z", ";", "w"]) {
        ui.mockInput.pressKey("l", { ctrl: true })
        const active = await draw()
        assert.match(active, /Ctrl\+L +; TUI +W Web +playground/)
        if (second === "ESCAPE") {
          console.log("Pending shortcut:", active.trim())
          ui.resize(36, 10)
          assert.match(await draw(), /Ctrl\+L +playground/)
          ui.resize(68, 10)
        }
        assert.equal(map.getPendingSequence().length, 1)
        ui.mockInput.pressKey(second)
        if (second === "ESCAPE") await new Promise((resolve) => setTimeout(resolve, 50))
        assert.equal(await draw(), idle)
        assert.equal(map.getPendingSequence().length, 0)
      }
      assert.deepEqual(hits, [plugin.id + ".open", plugin.id + ".web"])
      console.log("OpenTUI keymap: Ctrl+L ; / Ctrl+L W, prefix priority and Escape passed")
    } finally {
      await ui.dispose()
    }
  }
  async function type(text) {
    await frame()
    await view.mockInput.typeText(text)
  }
  const enter = () => key("RETURN"),
    back = () => key("ESCAPE"),
    down = () => key("ARROW_DOWN"),
    right = () => key("ARROW_RIGHT")
  async function choose(index = 0) {
    await key("HOME")
    for (let i = 0; i < index; i++) await down()
    await enter()
  }
  async function answer(allow) {
    if (allow) await right()
    await enter()
  }
  async function fill(value) {
    await frame()
    const input = view.renderer.currentFocusedRenderable
    assert.ok(input, "Input did not receive focus")
    input.value = ""
    await type(value)
    const lines = (await frame()).split("\n")
    assert.match(lines.at(-1), /Enter.*Esc/)
    assert.ok(input.y < lines.length - 1, "Prompt actions should follow the input")
    assert.equal(input.parent.height, lines.length + 1, "Leave one empty row below the footer")
    await enter()
  }
  try {
    await run({
      keys,
      verifySequences: () => {
        checkSequences = true
      },
      fromWeb,
      frame,
      key,
      type,
      enter,
      back,
      down,
      right,
      choose,
      answer,
      fill,
      delay,
      calls,
      alerts,
      removed,
    })
    for (let i = 0; i < 5 && render; i++) await back()
    assert.ok(!render, "Esc did not close")
    await done
    assert.equal(dialogFrame.getWidth().value, 60, "Restore host dialog width on exit")
    if (checkSequences) await verifySequences()
    await providerCommands.find((item) => item.title === "Provider Studio Web").run()
    assert.equal(calls.at(-1).kind, "web")
    assert.deepEqual(alerts, [])
    assert.equal(mounts, 1)
    assert.equal(clears, 1)
    assert.ok(!calls.some((c) => ["preview", "apply"].includes(c.kind)))
  } finally {
    cleanup()
    assert.equal(hint, undefined)
    assert.equal(changed, undefined)
    await view?.dispose()
  }
}
for (const [cellPixels, columns] of [
  [undefined, 67],
  [10, 70],
]) {
  await exercise(
    async ({ frame, enter }) => {
      assert.equal((await frame()).match(/─+/u)?.[0].length, columns - 4)
      await enter()
      assert.equal((await frame()).match(/─+/u)?.[0].length, columns - 4)
    },
    { width: 100, cellPixels },
  )
}
await exercise(
  async ({ frame, key, choose, fill }) => {
    await key("ARROW_LEFT")
    await choose(3)
    await fill("F6")
    await choose(3)
    const prompt = await frame()
    assert.match(prompt, /F6[\s\S]*Enter Accept +Esc Cancel$/)
    await key("ESCAPE")
    assert.doesNotMatch(await frame(), /Enter Accept/)
  },
  { width: 42, height: 10, language: "en" },
)
await exercise(async ({ frame, key, choose, enter, keys, verifySequences }) => {
  await key("ARROW_LEFT")
  await choose(3)
  await key("l", { ctrl: true })
  await key(";")
  assert.match(await frame(), /\n  Ctrl\+L ;\s*\n/)
  await enter()
  assert.deepEqual(keys(), ["ctrl+l;", false])
  await choose(4)
  await key("l", { ctrl: true })
  await enter()
  assert.match(await frame(), /单段快捷键不能与双段/)
  await enter()
  await choose(4)
  await key("l", { ctrl: true })
  await key("w")
  await enter()
  assert.deepEqual(keys(), ["ctrl+l;", "ctrl+lw"])
  await verifySequences()
})
await exercise(async ({ frame, key, choose, fill, keys, fromWeb }) => {
  await key("ARROW_LEFT")
  assert.match(await frame(), /打开 TUI 快捷键.*未设置/)
  await choose(3)
  await key("F6")
  assert.match(await frame(), /\n  F6\s*\n/)
  assert.deepEqual(keys(), [false, false])
  await key("RETURN")
  assert.deepEqual(keys(), ["f6", false])
  for (const invalid of ["a", "7", ";"]) {
    await choose(3)
    await key("BACKSPACE")
    await key(invalid)
    await key("RETURN")
    assert.match(await frame(), /单键仅支持 F1–F12/)
    await key("RETURN")
    assert.deepEqual(keys(), ["f6", false])
  }
  await choose(3)
  const prompt = await frame()
  console.log(prompt)
  assert.match(prompt, /F6[\s\S]*Enter 确定 +Esc 取消$/)
  await key("k", { ctrl: true, meta: true })
  assert.match(await frame(), /\n  Ctrl\+Alt\+K\s*\n/)
  await key("ESCAPE")
  assert.deepEqual(keys(), ["f6", false])
  assert.doesNotMatch(await frame(), /Enter 确定/)
  await choose(4)
  await fill("f6")
  assert.match(await frame(), /两个快捷键不能相同/)
  await key("RETURN")
  await choose(4)
  await key("F7", true)
  assert.match(await frame(), /\n  Shift\+F7\s*\n/)
  await key("F7")
  assert.match(await frame(), /\n  F7\s*\n/)
  await key("RETURN")
  assert.deepEqual(keys(), ["f6", "f7"])
  await choose(3)
  await key("BACKSPACE")
  await key("RETURN")
  assert.deepEqual(keys(), [false, "f7"])
  await fromWeb({ tui: "ctrl+alt+k", web: "" })
  assert.deepEqual(keys(), ["ctrl+alt+k", false])
  await fromWeb({ tui: "", web: "" })
  assert.deepEqual(keys(), [false, false])
})
await exercise(async ({ frame, enter, key, back, calls, right, delay }) => {
  await frame()
  await right()
  const previous = await frame()
  const release = delay("archives")
  await right()
  assert.equal(calls.at(-1).kind, "archives")
  assert.equal(await frame(), previous)
  await enter()
  assert.equal(await frame(), previous)
  release()
  assert.match(await frame(), /Backup 1/)
  await right()
  await right()
  await enter()
  await back()
  assert.equal(calls.filter((x) => x.kind === "read").length, 1)
  const save = delay("reorder")
  const first = await frame()
  await key("ARROW_DOWN", true)
  assert.equal(await frame(), first)
  save()
  assert.match(await frame(), /› river/)
})
await exercise(async ({ frame, enter, key, back, calls }) => {
  const home = await frame()
  console.log(home)
  assert.match(home, /供应商.*模板.*存档.*设置/)
  assert.match(home, /› river.*Chat.*3 个模型/)
  assert.doesNotMatch(home, /切换范围|Web 管理|创建协议别名/)
  await key("ARROW_DOWN", true)
  assert.deepEqual(calls.at(-2).after, ["demo", "river", "other"])
  await enter()
  console.log(await frame())
  assert.match(await frame(), /› one.*可选/)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.match(await frame(), /three.*可选/)
  assert.equal(calls.at(-1).kind, "availability")
  await key("ARROW_DOWN", true)
  assert.deepEqual(calls.at(-2).after, ["two", "one", "three"])
  await back()
  assert.match(await frame(), /› river/)
})
await exercise(async ({ enter, key, down, frame, back, calls, delay }) => {
  await enter()
  await key("TAB")
  await down()
  const release = delay("discover")
  await enter()
  assert.match(await frame(), /正在获取模型[\s\S]*river[\s\S]*等待响应 · \d+ s/)
  await enter()
  assert.equal(calls.filter((x) => x.kind === "discover").length, 1)
  await back()
  assert.match(await frame(), /› 获取模型/)
  await down()
  release()
  await tick()
  assert.match(await frame(), /› 编辑供应商/)
  assert.ok(!calls.some((x) => x.kind === "save"))
})
for (const cancel of [true, false])
  await exercise(
    async ({ enter, down, key, type, frame, back, calls, delay }) => {
      assert.match(await frame(), /Providers.*Templates.*Backups.*Settings/)
      await enter()
      await key("TAB")
      await down()
      const release = delay("discover")
      await enter()
      assert.match(await frame(), /Fetching models[\s\S]*Waiting for response/)
      release()
      assert.match(await frame(), /model-0/)
      await key(" ")
      await type("299")
      await key(" ")
      assert.match(await frame(), /2\/300/)
      assert.match(await frame(), /model-299/)
      if (cancel) await back()
      else await enter()
      const save = calls.find((x) => x.kind === "save")
      if (cancel) assert.ok(!save)
      else assert.deepEqual(Object.keys(save.providers.river.models).slice(-2), ["model-0", "model-299"])
    },
    { width: 42, language: "en" },
  )
for (const mode of ["id", "template", "catalog"])
  await exercise(async ({ enter, back, type, frame, choose, calls }) => {
    await enter()
    await enter()
    assert.match(await frame(), /匹配[\s\S]*测试[\s\S]*编辑[\s\S]*删除/)
    await enter()
    if (mode === "catalog") await choose(4)
    await choose(["id", "template", "catalog"].indexOf(mode))
    if (mode === "catalog") {
      await type("test")
      await enter()
      await type("Example")
    }
    if (mode === "id") {
      assert.match(await frame(), /匹配 ID/)
      assert.ok(!calls.some((c) => c.kind === "catalog"))
    }
    if (mode === "template") assert.match(await frame(), /文本对话/)
    await enter()
    await choose(1)
    const diff = await frame()
    assert.match(diff, /→/)
    assert.match(diff, /字段变更/)
    assert.doesNotMatch(diff, /OpenCode · |Models.dev · /)
    await back()
    await choose(0)
    const save = calls.find((x) => x.kind === "save")
    assert.ok(save, diff)
    if (mode === "id")
      assert.deepEqual(save.providers.river.models.one.reasoning.effort, ["low", "high", "max"])
    if (mode === "catalog") {
      assert.equal(save.providers.river.models.one.tools, true)
      assert.equal(calls.find((c) => c.kind === "preferences").value.officialOnly, false)
    }
    if (mode === "template") assert.equal(save.providers.river.models.one.protocol, "Chat")
  })
await exercise(async ({ choose, enter, fill, calls, frame, key }) => {
  await enter()
  await enter()
  await choose(2)
  await key("END")
  await key("ARROW_UP")
  assert.match(await frame(), /› 填入厂商档位/)
  await enter()
  await choose(1)
  await fill("renamed")
  await choose(0)
  const save = calls.find((c) => c.kind === "save")
  assert.deepEqual(save.renameModel, { pid: "river", from: "one", to: "renamed" })
  assert.deepEqual(save.providers.river.models.one.reasoning.effort, ["low", "high", "max"])
  assert.match(await frame(), /› renamed/)
  await enter()
  await choose(4)
  assert.match(await frame(), /› renamed.*已禁用/)
})
for (const allow of [false, true])
  await exercise(async ({ choose, answer, enter, calls, down, removed, frame, key, delay }) => {
    await enter()
    await enter()
    await choose(1)
    await enter()
    await choose(2)
    const release = delay("probe")
    await answer(allow)
    if (allow) {
      assert.match(await frame(), /正在测试模型[\s\S]*等待响应/)
      await enter()
      assert.equal(calls.filter((c) => c.kind === "probe").length, 1)
    }
    release()
    await tick()
    if (allow) await answer(true)
    assert.equal(
      calls.some((c) => c.kind === "probe"),
      allow,
    )
    assert.equal(
      calls.some((c) => c.kind === "save"),
      allow,
    )
    await enter()
    await choose(3)
    await answer(false)
    assert.equal(calls.filter((c) => c.kind === "save").length, Number(allow))
    for (let i = 0; i < 6; i++) await down()
    await enter()
    await down()
    const accounts = await frame()
    assert.match(accounts, /Temporary[^\n]*✓ 使用中/)
    assert.match(accounts, /› Backup key/)
    assert.equal(accounts.match(/✓ 使用中/g)?.length, 1)
    await key("HOME")
    await enter()
    await choose(2)
    await answer(allow)
    assert.deepEqual(removed, allow ? [{ credentialID: "temp" }] : [])
  })
await exercise(async ({ right, down, choose, answer, fill, enter, calls, frame }) => {
  await right()
  await enter()
  await choose(1)
  await fill("Example")
  await fill('{"tools":true}')
  assert.deepEqual(calls.find((c) => c.kind === "library").library.templates, [
    { name: "Example", values: { tools: true }, version: 1 },
  ])
  await right()
  await enter()
  await fill("Two")
  await down()
  await enter()
  await choose(0)
  await enter()
  await choose(1)
  await fill("Three")
  await enter()
  await choose(2)
  await answer(true)
  assert.deepEqual(
    calls.filter((c) => c.command).map((c) => c.command.type),
    ["create", "switch", "rename", "remove"],
  )
  await right()
  await enter()
  assert.match(await frame(), /项目/)
  assert.equal(calls.at(-1).scope, "project")
})
console.log(
  "TUI: navigation, ordering, search, discovery, matching, edits, tests, accounts, templates, backups and scope passed",
)
