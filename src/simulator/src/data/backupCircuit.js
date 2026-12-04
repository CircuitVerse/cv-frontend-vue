import { projectSavedSet } from './project'
import { moduleList, updateOrder } from '../metadata'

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

    var data = {}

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
        data.nodes.push(scope.allNodes.indexOf(scope.nodes[i]))
    }

    // Restoring the connections
    for (let i = 0; i < scope.SubCircuit.length; i++) {
        scope.SubCircuit[i].makeConnections()
    }

    return data
}

/**
 * Check whether two backups differ only in the circuit name or the attached test, which undo
 * and redo keep as they are
 * @param {string} backup - latest backup
 * @param {Object} data - current backup data
 * @return {boolean}
 * @category data
 */
function sameCircuit(backup, data) {
    const latest = JSON.parse(backup)
    return (
        JSON.stringify({
            ...data,
            name: latest.name,
            testbenchData: latest.testbenchData,
        }) === backup
    )
}

// Name and attached test in each scope's latest backup, so ordinary edits skip sameCircuit
const latestMeta = new WeakMap()

export function scheduleBackup(scope = globalScope) {
    const data = backUp(scope)
    var backup = JSON.stringify(data)
    const latest = scope.backups[scope.backups.length - 1]
    if (latest !== backup) {
        const meta = JSON.stringify([data.name, data.testbenchData])
        if (
            latest !== undefined &&
            latestMeta.get(scope) !== meta &&
            sameCircuit(latest, data)
        ) {
            // Not an undo step of its own, since undoing it would change nothing visible
            scope.backups[scope.backups.length - 1] = backup
        } else {
            scope.backups.push(backup)
            scope.history = []
        }
        latestMeta.set(scope, meta)
        scope.timeStamp = new Date().getTime()
        projectSavedSet(false)
    }

    return backup
}
