/* eslint-disable import/no-cycle */
import { layoutModeGet } from '../layoutMode'
import Scope, { scopeList } from '../circuit'
import { loadScope } from './load'
import { updateRestrictedElementsInScope } from '../restrictedElementDiv'
import { forceResetNodesSet } from '../engine'

// Declare global variables
declare let globalScope: Scope
declare let loading: boolean

/**
 * Function to restore copy from backup
 * @param scope - The circuit on which undo is called
 * @category data
 */
export default function undo(scope: Scope = globalScope): void {
    if (layoutModeGet() || scope.backups.length < 2) return

    const { ox, oy, scale } = saveGlobalScopePosition()
    resetGlobalScopePosition()

    loading = true
    const targetBackup = scope.backups[scope.backups.length - 2]
    const tempScope = createTempScope(scope, targetBackup)
    if (!tempScope) {
        restoreGlobalScopePosition(ox, oy, scale)
        loading = false
        return
    }

    const undoData = popLastBackup(scope)
    if (undoData) {
        scope.history.push(undoData)
    }
    tempScope.backups = scope.backups
    tempScope.history = scope.history

    updateGlobalScope(tempScope, ox, oy, scale)
    forceResetNodesSet(true)
    updateRestrictedElementsInScope()
}

function saveGlobalScopePosition() {
    return {
        ox: globalScope.ox,
        oy: globalScope.oy,
        scale: globalScope.scale,
    }
}

function resetGlobalScopePosition() {
    globalScope.ox = 0
    globalScope.oy = 0
}

function restoreGlobalScopePosition(ox: number, oy: number, scale: number) {
    globalScope.ox = ox
    globalScope.oy = oy
    globalScope.scale = scale
}

function popLastBackup(scope: Scope): string | undefined {
    return scope.backups.pop()
}

function createTempScope(scope: Scope, backupData: string): Scope | undefined {
    const tempScope = new Scope(scope.name)

    try {
        loadScope(tempScope, JSON.parse(backupData))
    } catch (error) {
        console.error('Failed to parse backup data:', error)
        return undefined
    }

    tempScope.id = scope.id
    tempScope.name = scope.name
    tempScope.testbenchData = scope.testbenchData

    return tempScope
}

function updateGlobalScope(tempScope: Scope, ox: number, oy: number, scale: number) {
    scopeList[tempScope.id] = tempScope
    globalScope = tempScope
    globalScope.ox = ox
    globalScope.oy = oy
    globalScope.scale = scale
    loading = false
}