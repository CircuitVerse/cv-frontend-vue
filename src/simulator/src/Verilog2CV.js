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
var synthesisInProgress = false;
const SERVER_SYNTHESIS_TIMEOUT_MS = 30000;

function showServerSynthesisTimeout() {
    const message = 'Verilog synthesis timed out after 30 seconds. Please try again.';
    showError(message);
    setVerilogOutput(message, 'error');
}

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
    if (synthesisInProgress) return;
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

export default function generateVerilogCircuit(
    verilogCode,
    scope = globalScope
) {
    if (synthesisInProgress) return;
    synthesisInProgress = true;
    clearVerilogOutput();
    setVerilogOutput('Compiling Verilog code...', 'info');
    
    var params = { code: verilogCode };
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), SERVER_SYNTHESIS_TIMEOUT_MS);
    return fetch('/api/v1/simulator/verilogcv', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(params),
        signal: abortController.signal,
    })
        .then((response) => {
            if (!response.ok) {
                throw response;
            }
            return response.json();
        })
        .then((circuitData) => {
            abortController.signal.throwIfAborted();
            scope.initialize();
            for (var id in scope.verilogMetadata.subCircuitScopeIds)
                delete scopeList[id];
            scope.verilogMetadata.subCircuitScopeIds = [];
            scope.verilogMetadata.code = verilogCode;
            var subCircuitScope = {};
            YosysJSON2CV(
                circuitData,
                globalScope,
                'verilogCircuit',
                subCircuitScope,
                true
            );
            changeCircuitName(circuitData.name);
            showMessage('Verilog Circuit Successfully Created');
            setVerilogOutput('Verilog Circuit Successfully Created', 'success');
        })
        .catch((error) => {
            if (abortController.signal.aborted) {
                showServerSynthesisTimeout();
            } else if (error.status == 500) {
                showError('Could not connect to Yosys');
                setVerilogOutput('Could not connect to Yosys server', 'error');
            } else if (error instanceof Response) {
                showError('There is some issue with the code');
                return error.json()
                    .then((errorMessage) => {
                        abortController.signal.throwIfAborted();
                        setVerilogOutput(errorMessage.message, 'error');
                    })
                    .catch(() => {
                        if (abortController.signal.aborted) {
                            showServerSynthesisTimeout();
                        } else {
                            setVerilogOutput('Server returned a non-JSON error response', 'error');
                        }
                    });
            } else {
                const message = error.message || 'Could not reach the synthesis server';
                showError(message);
                setVerilogOutput(message, 'error');
            }
        })
        .finally(() => {
            clearTimeout(timeout);
            synthesisInProgress = false;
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
