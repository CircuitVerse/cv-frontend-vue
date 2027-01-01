import { projectSavedSet } from './project'
import { moduleList, updateOrder } from '../metadata'
import { clearNodeIndexMap, setNodeIndexMap } from '../node'

/* eslint-disable no-param-reassign */
function extract(obj) {
    return obj.saveObject()
}

// Check if there is anything to backup - to be deprecated
/**
 * Check if backup is available
 * @param {Scope} scope
 * @return {boolean}
 * @category data
 */
export function checkIfBackup(scope) {
    for (let i = 0; i < updateOrder.length; i++) {
        if (scope[updateOrder[i]].length) return true
    }
    return false
}

export function backUp(scope = globalScope) {
    // Disconnection of subcircuits are needed because these are the connections between nodes
    // in current scope and those in the subcircuit's scope
    for (let i = 0; i < scope.SubCircuit.length; i++) {
        scope.SubCircuit[i].removeConnections()
    }

    // Build a temporary node-to-index map once per backup so findNode() and
    // intermediate-node serialization run in O(1) instead of O(N) per lookup.
    // Guard with has() to match Array.prototype.indexOf() first-match semantics.
    const nodeIndexMap = new Map()
    for (let i = 0; i < scope.allNodes.length; i++) {
        const node = scope.allNodes[i]
        if (!nodeIndexMap.has(node)) {
            nodeIndexMap.set(node, i)
        }
    }

    var data = {}

    setNodeIndexMap(scope, nodeIndexMap)
    try {
        // Storing layout
        data.layout = scope.layout

        // Storing Verilog Properties
        data.verilogMetadata = scope.verilogMetadata

        // Storing all nodes
        data.allNodes = scope.allNodes.map(extract)

        // Storing test attached to scope
        data.testbenchData = scope.testbenchData

        // Storing other details
        data.id = scope.id
        data.name = scope.name

        // Storing details of all module objects
        for (let i = 0; i < moduleList.length; i++) {
            if (scope[moduleList[i]].length) {
                data[moduleList[i]] = scope[moduleList[i]].map(extract)
            }
        }

        // Adding restricted circuit elements used in the save data
        data.restrictedCircuitElementsUsed = scope.restrictedCircuitElementsUsed

        // Storing intermediate nodes (nodes in wires)
        data.nodes = []
        for (let i = 0; i < scope.nodes.length; i++) {
            const idx = nodeIndexMap.get(scope.nodes[i])
            data.nodes.push(idx !== undefined ? idx : -1)
        }
    } finally {
        clearNodeIndexMap(scope)
    }

    // Restoring the connections
    for (let i = 0; i < scope.SubCircuit.length; i++) {
        scope.SubCircuit[i].makeConnections()
    }

    return data
}

export function scheduleBackup(scope = globalScope) {
    var backup = JSON.stringify(backUp(scope))
    if (
        scope.backups.length === 0 ||
        scope.backups[scope.backups.length - 1] !== backup
    ) {
        scope.backups.push(backup)
        scope.history = []
        scope.timeStamp = new Date().getTime()
        projectSavedSet(false)
    }

    return backup
}
