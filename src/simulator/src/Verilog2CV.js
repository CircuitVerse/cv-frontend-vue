import {
    createNewCircuitScope,
    switchCircuit,
    changeCircuitName,
} from './circuit';
import SubCircuit from './subcircuit';
import { simulationArea } from './simulationArea';
import CodeMirror from 'codemirror/lib/codemirror.js';
import 'codemirror/lib/codemirror.css';

// Importing CodeMirror themes
import 'codemirror/theme/3024-day.css';
import 'codemirror/theme/solarized.css';
import 'codemirror/theme/elegant.css';
import 'codemirror/theme/neat.css';
import 'codemirror/theme/idea.css';
import 'codemirror/theme/neo.css';
import 'codemirror/theme/3024-night.css';
import 'codemirror/theme/blackboard.css';
import 'codemirror/theme/cobalt.css';
import 'codemirror/theme/the-matrix.css';
import 'codemirror/theme/night.css';
import 'codemirror/theme/monokai.css';
import 'codemirror/theme/midnight.css';

import 'codemirror/addon/hint/show-hint.css';
import 'codemirror/mode/verilog/verilog.js';
import 'codemirror/addon/edit/closebrackets.js';
import 'codemirror/addon/edit/matchbrackets.js';
import 'codemirror/addon/hint/anyword-hint.js';
import 'codemirror/addon/hint/show-hint.js';
import 'codemirror/addon/display/autorefresh.js';
import { showError, showMessage } from './utils';
import { showProperties } from './ux';
import { useSimulatorMobileStore } from '#/store/simulatorMobileStore';
import { useSynthesisStore } from '#/store/synthesisStore';
import { useVerilogStore } from '#/store/verilogStore';
import { toRefs } from 'vue';

var editor;
var verilogMode = false;

export async function createVerilogCircuit() {
    const returned = await createNewCircuitScope(
        undefined,
        undefined,
        true,
        true
    );

    if (returned) {
        verilogModeSet(true);

        try {
            const simulatorMobileStore = toRefs(useSimulatorMobileStore());
            simulatorMobileStore.isVerilog.value = true;
        } catch (error) {
            console.error('Failed to update simulatorMobileStore:', error);
        }
    }
}

export function saveVerilogCode() {
    var code = editor.getValue();
    globalScope.verilogMetadata.code = code;
    generateVerilogCircuit(code);
}

export function applyVerilogTheme(theme) {
    localStorage.setItem('verilog-theme', theme);
    editor.setOption('theme', theme);
}

// Lazy-init: cannot call stores at module scope because
// this file is imported before app.use(pinia) runs. Cache on first use.
let _synthesisStore = null;
function getSynthesisStore() {
    if (!_synthesisStore) _synthesisStore = useSynthesisStore();
    return _synthesisStore;
}

let _verilogStore = null;
function getVerilogStore() {
    if (!_verilogStore) _verilogStore = useVerilogStore();
    return _verilogStore;
}

function setVerilogOutput(text, type = 'info') {
    getSynthesisStore().addMessage(text, type);
}

function clearVerilogOutput() {
    getSynthesisStore().clearMessages();
}

export function resetVerilogCode() {
    editor.setValue(globalScope.verilogMetadata.code);
}

export function hasVerilogCodeChanges() {
    return editor.getValue() != globalScope.verilogMetadata.code;
}

export function verilogModeGet() {
    return verilogMode;
}

export function verilogModeSet(mode) {
    if (mode == verilogMode) return;
    verilogMode = mode;
    if (mode) {
        const code_window = document.getElementById('code-window');
        if (code_window) code_window.style.display = 'block';

        const elementPanel = document.querySelector('.elementPanel');
        if (elementPanel) elementPanel.style.display = 'none';

        const timingDiagramPanel = document.querySelector('.timing-diagram-panel');
        if (timingDiagramPanel) timingDiagramPanel.style.display = 'none';

        const quickBtn = document.querySelector('.quick-btn');
        if (quickBtn) quickBtn.style.display = 'none';

        const verilogEditorPanel = document.getElementById('verilogEditorPanel');
        if (verilogEditorPanel) verilogEditorPanel.style.display = 'block';

        if (!embed) {
            simulationArea.lastSelected = globalScope.root;
            showProperties(undefined);
            showProperties(simulationArea.lastSelected);
        }
        resetVerilogCode();
    } else {
        getVerilogStore().hideTerminal();

        const code_window = document.getElementById('code-window');
        if (code_window) code_window.style.display = 'none';

        const elementPanel = document.querySelector('.elementPanel');
        if (elementPanel) elementPanel.style.display = '';

        const timingDiagramPanel = document.querySelector('.timing-diagram-panel');
        if (timingDiagramPanel) timingDiagramPanel.style.display = '';

        const quickBtn = document.querySelector('.quick-btn');
        if (quickBtn) quickBtn.style.display = '';

        const verilogEditorPanel = document.getElementById('verilogEditorPanel');
        if (verilogEditorPanel) verilogEditorPanel.style.display = 'none';
    }
}

import yosysTypeMap from './VerilogClasses';

class verilogSubCircuit {
    constructor(circuit) {
        this.circuit = circuit;
    }

    getPort(portName) {
        var numInputs = this.circuit.inputNodes.length;
        var numOutputs = this.circuit.outputNodes.length;

        for (var i = 0; i < numInputs; i++) {
            if (this.circuit.data.Input[i].label == portName) {
                return this.circuit.inputNodes[i];
            }
        }

        for (var i = 0; i < numOutputs; i++) {
            if (this.circuit.data.Output[i].label == portName) {
                return this.circuit.outputNodes[i];
            }
        }
    }
}

export function YosysJSON2CV(
    JSON,
    parentScope = globalScope,
    name = 'verilogCircuit',
    subCircuitScope = {},
    root = false
) {
    var parentID = parentScope.id;
    var subScope;
    if (root) {
        subScope = parentScope;
    } else {
        subScope = newCircuit(name, undefined, true, false);
    }
    var circuitDevices = {};

    for (var subCircuitName in JSON.subcircuits) {
        var scope = YosysJSON2CV(
            JSON.subcircuits[subCircuitName],
            subScope,
            subCircuitName,
            subCircuitScope
        );
        subCircuitScope[subCircuitName] = scope.id;
    }

    for (var device in JSON.devices) {
        var deviceType = JSON.devices[device].type;
        if (deviceType == 'Subcircuit') {
            var subCircuitName = JSON.devices[device].celltype;
            circuitDevices[device] = new verilogSubCircuit(
                new SubCircuit(
                    500,
                    500,
                    undefined,
                    subCircuitScope[subCircuitName]
                )
            );
        } else {
            circuitDevices[device] = new yosysTypeMap[deviceType](
                JSON.devices[device]
            );
        }
    }

    for (var connection in JSON.connectors) {
        var fromId = JSON.connectors[connection]['from']['id'];
        var fromPort = JSON.connectors[connection]['from']['port'];
        var toId = JSON.connectors[connection]['to']['id'];
        var toPort = JSON.connectors[connection]['to']['port'];

        var fromObj = circuitDevices[fromId];
        var toObj = circuitDevices[toId];

        var fromPortNode = fromObj.getPort(fromPort);
        var toPortNode = toObj.getPort(toPort);

        fromPortNode.connect(toPortNode);
    }

    if (!root) {
        switchCircuit(parentID);
        return subScope;
    }
}

// Ports that keep their name also keep their id and place, so circuits that use this
// one as a subcircuit stay connected. New ports go to the next free place.
function keepPortLayout(scope, previous) {
    const ports = [...scope.Input, ...scope.Output];
    const added = ports.filter((port) => {
        const old = previous[port.objectType].find(({ label }) => label === port.label);
        if (old) port.layoutProperties = { ...old.layoutProperties };
        return !old;
    });
    if (added.length === ports.length) return;

    Object.assign(scope.layout, previous.layout);
    added.forEach((port) => { port.layoutProperties.y = undefined; });
    added.forEach(({ objectType, layoutProperties }) => {
        const x = objectType === 'Input' ? 0 : scope.layout.width;
        const isTaken = (y) => ports.some(({ layoutProperties: other }) =>
            other.x === x && Math.abs(other.y - y) < 20);
        let y = 20;
        while (isTaken(y)) y += 10;
        Object.assign(layoutProperties, { x, y });
        scope.layout.height = Math.max(scope.layout.height, y + 20);
    });
}

// Builds the new circuit in place of the old one, or keeps the old one if that fails.
export function replaceVerilogCircuit(circuitData, scope) {
    // initialize() assigns new arrays, so a shallow copy still holds the old circuit.
    const previous = { ...scope, layout: { ...scope.layout } };
    scope.initialize();
    try {
        YosysJSON2CV(circuitData, globalScope, 'verilogCircuit', {}, true);
        keepPortLayout(scope, previous);
    } catch (error) {
        Object.assign(scope, previous);
        throw error;
    }
}

export default function generateVerilogCircuit(
    verilogCode,
    scope = globalScope
) {
    clearVerilogOutput();
    setVerilogOutput('Compiling Verilog code...', 'info');
    
    var params = { code: verilogCode };
    fetch('/api/v1/simulator/verilogcv', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(params),
    })
        .then((response) => {
            if (!response.ok) {
                throw response;
            }
            return response.json();
        })
        .then((circuitData) => {
            for (var id in scope.verilogMetadata.subCircuitScopeIds)
                delete scopeList[id];
            scope.verilogMetadata.subCircuitScopeIds = [];
            scope.verilogMetadata.code = verilogCode;
            replaceVerilogCircuit(circuitData, scope);
            changeCircuitName(circuitData.name);
            showMessage('Verilog Circuit Successfully Created');
            setVerilogOutput('Verilog Circuit Successfully Created', 'success');
        })
        .catch((error) => {
            if (error.status == 500) {
                showError('Could not connect to Yosys');
                setVerilogOutput('Could not connect to Yosys server', 'error');
            } else if (error instanceof Response) {
                showError('There is some issue with the code');
                error.json().then((errorMessage) => {
                    setVerilogOutput(errorMessage.message, 'error');
                });
            } else {
                const message = error.message || 'Could not reach the synthesis server';
                showError(message);
                setVerilogOutput(message, 'error');
            }
        });
}

export function setupCodeMirrorEnvironment() {
    var myTextarea = document.getElementById('codeTextArea');

    CodeMirror.commands.autocomplete = function (cm) {
        cm.showHint({ hint: CodeMirror.hint.anyword });
    };

    editor = CodeMirror.fromTextArea(myTextarea, {
        mode: 'verilog',
        autoRefresh: true,
        styleActiveLine: true,
        lineNumbers: true,
        autoCloseBrackets: true,
        matchBrackets: true,
        smartIndent: true,
        indentWithTabs: true,
        extraKeys: { 'Ctrl-Space': 'autocomplete' },
    });

    if (!localStorage.getItem('verilog-theme')) {
        localStorage.setItem('verilog-theme', 'default');
    } else {
        const prevtheme = localStorage.getItem('verilog-theme');
        editor.setOption('theme', prevtheme);
    }

    editor.setValue('// Write Some Verilog Code Here!');
    setTimeout(function () {
        editor.refresh();
    }, 1);
}
