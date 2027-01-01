import { setup } from "../src/setup";
import { verilog } from "../src/verilog";
import Input from "../src/modules/Input";
import Output from "../src/modules/Output";
import ALU from "../src/modules/ALU";
import Scope, { scopeList } from "../src/circuit";
import { runYosys } from "@yowasp/yosys";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import { createRouter, createWebHistory } from "vue-router";
import i18n from "#/locales/i18n";
import { routes } from "#/router";
import vuetify from "#/plugins/vuetify";
import simulator from "#/pages/simulator.vue";

vi.mock("codemirror", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fromTextArea: vi.fn(() => ({ setValue: () => {} })),
  };
});

vi.mock("codemirror-editor-vue3", () => ({
  defineSimpleMode: vi.fn(),
}));

function exportALU(bitWidth, { reloaded = false, connectCarry = true } = {}) {
  const scope = new Scope("AluExport");
  scopeList[scope.id] = scope;

  try {
    const alu = new ALU(100, 100, scope, "RIGHT", bitWidth);
    [
      [alu.inp1, "a", bitWidth],
      [alu.inp2, "b", bitWidth],
      [alu.controlSignalInput, "sel", 3],
    ].forEach(([node, label, width], index) => {
      const input = new Input(0, index * 30, scope, "RIGHT", width);
      input.label = label;
      input.output1.connect(node);
    });

    const result = new Output(300, 0, scope, "LEFT", bitWidth);
    result.label = "result";
    alu.output.connect(result.inp1);

    if (connectCarry) {
      const carry = new Output(300, 60, scope, "LEFT", 1);
      carry.label = "carry";
      alu.carryOut.connect(carry.inp1);
    }

    // loading a saved ALU puts the output node before carryOut
    if (reloaded) {
      alu.nodeList.splice(alu.nodeList.indexOf(alu.output), 1);
      alu.nodeList.splice(alu.nodeList.indexOf(alu.carryOut), 0, alu.output);
    }

    const code = verilog.exportVerilog(scope);
    return code.slice(code.indexOf("module AluExport("));
  } finally {
    delete scopeList[scope.id];
  }
}

// Proves with Yosys that the exported ALU gives the expected outputs
async function checkALU(code, width, cases) {
  const checks = cases.map(
    ([ctrl, a, b, result, carry], i) => `
  wire [${width - 1}:0] r${i};
  wire c${i};
  AluExport u${i}(.result(r${i}), .carry(c${i}), .a(${width}'d${a}), .b(${width}'d${b}), .sel(3'd${ctrl}));
  assign ok[${i}] = (r${i} == ${width}'d${result}) && (c${i} == 1'd${carry});`,
  );
  const top = `${code}
module Check(output pass);
  wire [${cases.length - 1}:0] ok;${checks.join("")}
  assign pass = &ok;
endmodule
`;
  let log = "";
  const collect = (bytes) => {
    if (bytes) log += new TextDecoder().decode(bytes);
  };
  await runYosys(
    [
      "-p",
      "read_verilog design.v; hierarchy -check -top Check; proc; flatten; opt -full; sat -prove pass 1 -verify",
    ],
    { "design.v": top },
    { stdout: collect, stderr: collect },
  );
  return log;
}

describe("ALU Verilog export", () => {
  let pinia;
  let router;

  beforeAll(async () => {
    pinia = createPinia();
    setActivePinia(pinia);

    router = createRouter({
      history: createWebHistory(),
      routes,
    });

    const elem = document.createElement("div");

    if (document.body) {
      document.body.appendChild(elem);
    }

    global.document.createRange = vi.fn(() => ({
      setEnd: vi.fn(),
      setStart: vi.fn(),
      getBoundingClientRect: vi.fn(() => ({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      })),
      getClientRects: vi.fn(() => ({
        item: vi.fn(() => null),
        length: 0,
        [Symbol.iterator]: vi.fn(() => []),
      })),
    }));

    global.globalScope = global.globalScope || {};

    mount(simulator, {
      global: {
        plugins: [pinia, router, i18n, vuetify],
      },
      attachTo: elem,
    });

    setup();
  });

  it.each([false, true])("connects ports by name (reloaded: %s)", (reloaded) => {
    const code = exportALU(4, { reloaded });

    expect(code).toContain(
      "ALU #(4) ALU_0(.carryOut(ALU_0_Cout), .out(ALU_0_Out), .A(a), .B(b), .ctrl(sel));",
    );
    expect(code).toContain("module ALU(carryOut, out, A, B, ctrl);");
  });

  it("leaves an unconnected carry port empty", () => {
    expect(exportALU(4, { connectCarry: false })).toContain(".carryOut()");
  });
  it("clears both outputs for the unused control 3", () => {
    const scope = new Scope("AluReserved");
    scopeList[scope.id] = scope;

    try {
      const alu = new ALU(100, 100, scope, "RIGHT", 4);
      alu.inp1.value = 9;
      alu.inp2.value = 8;

      alu.controlSignalInput.value = 2;
      alu.resolve();
      expect([alu.output.value, alu.carryOut.value]).toEqual([1, 1]);

      alu.controlSignalInput.value = 3;
      alu.resolve();
      expect([alu.output.value, alu.carryOut.value]).toEqual([0, 0]);
    } finally {
      delete scopeList[scope.id];
    }
  });
    it("compares 32-bit operands as unsigned", () => {
    const scope = new Scope("AluCompare");
    scopeList[scope.id] = scope;

    try {
      const alu = new ALU(100, 100, scope, "RIGHT", 32);
      alu.inp1.value = -1; // 0xFFFFFFFF from a bitwise operator
      alu.inp2.value = 1;
      alu.controlSignalInput.value = 7;
      alu.resolve();
      expect(alu.output.value).toBe(0);
    } finally {
      delete scopeList[scope.id];
    }
  });
  // [ctrl, a, b, result, carry]
  it.each([
    [
      1,
      [
        [0, 1, 1, 1, 0],
        [1, 1, 0, 1, 0],
        [2, 1, 1, 0, 1],
        [6, 0, 1, 1, 0],
        [7, 0, 1, 1, 0],
      ],
    ],
    [
      4,
      [
        [0, 12, 10, 8, 0],
        [1, 12, 10, 14, 0],
        [2, 9, 8, 1, 1],
        [2, 3, 5, 8, 0],
        [3, 15, 15, 0, 0],
        [4, 12, 10, 4, 0],
        [5, 12, 10, 13, 0],
        [6, 3, 5, 14, 0],
        [7, 3, 5, 1, 0],
        [7, 5, 3, 0, 0],
      ],
    ],
    [
      32,
      [
        [2, 4294967295, 1, 0, 1],
        [6, 0, 1, 4294967295, 0],
        [7, 1, 4294967295, 1, 0],
      ],
    ],
  ])(
    "matches the simulator at %i bits",
    async (width, cases) => {
      const log = await checkALU(exportALU(width), width, cases);

      expect(log).toContain("SUCCESS");
      expect(log).not.toContain("Latch inferred");
    },
    120000,
  );
});