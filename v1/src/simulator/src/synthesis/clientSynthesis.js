// Client-side synthesis — spawns a web worker for YoWASP Yosys

var worker = null
var requestId = 0
var busy = false
var activeTaskType = null
var runCount = 0
var pendingLintTasks = []
var pendingSynthesizeTask = null

var DEFAULT_SYNTHESIS_TIMEOUT_MS = 30000
var MAX_RUNS_BEFORE_RECYCLE = 50

function maybeRecycleWorker(currentWorker) {
    runCount++
    if (runCount >= MAX_RUNS_BEFORE_RECYCLE) {
        currentWorker.terminate()
        if (worker === currentWorker) worker = null
        runCount = 0
    }
}

function runWorkerTask(type, verilogCode, onProgress, options = {}) {
    var timeoutMs = options.timeoutMs ?? DEFAULT_SYNTHESIS_TIMEOUT_MS

    return new Promise((resolve, reject) => {
        if (!verilogCode || !verilogCode.trim()) {
            reject(new Error('Verilog code cannot be empty'))
            return
        }

        if (busy) {
            if (type === 'lint') {
                var consumer = options.consumer || 'default'
                var shouldCoalesce = options.coalesce !== false
                if (shouldCoalesce) {
                    for (var i = pendingLintTasks.length - 1; i >= 0; i--) {
                        if (pendingLintTasks[i].consumer === consumer && pendingLintTasks[i].coalesce) {
                            pendingLintTasks[i].resolve({ valid: null, superseded: true })
                            pendingLintTasks.splice(i, 1)
                        }
                    }
                }
                pendingLintTasks.push({
                    consumer,
                    coalesce: shouldCoalesce,
                    verilogCode,
                    onProgress,
                    options,
                    resolve,
                    reject,
                })
                return
            }
            if (type === 'synthesize' && activeTaskType === 'lint') {
                if (pendingSynthesizeTask) {
                    pendingSynthesizeTask.reject(new Error('A newer Verilog synthesis task was queued'))
                }
                pendingSynthesizeTask = { verilogCode, onProgress, options, resolve, reject }
                return
            }
            reject(new Error('A Verilog task is already in progress'))
            return
        }

        executeTask(type, verilogCode, timeoutMs, onProgress, resolve, reject)
    })
}

function executeTask(type, verilogCode, timeoutMs, onProgress, resolve, reject) {
    if (!worker) {
        try {
            worker = new Worker(new URL('./synthesisWorker.js', import.meta.url), { type: 'module' })
        } catch (err) {
            reject(new Error('Failed to create synthesis worker: ' + err.message))
            return
        }
    }

    var id = ++requestId
    var timer = null
    var currentWorker = worker
    busy = true
    activeTaskType = type

    function handleMessage(e) {
        if (e.data.id !== id) return

        switch (e.data.type) {
            case 'progress':
                if (onProgress) onProgress(e.data.message)
                break

            case 'result':
                cleanup({ recycle: true })
                resolve(e.data.data)
                break

            case 'error':
                cleanup({ recycle: true })
                var err = new Error(e.data.message)
                if (e.data.line) err.line = e.data.line
                reject(err)
                break
        }
    }

    function disposeWorker() {
        currentWorker.terminate()
        if (worker === currentWorker) worker = null
        runCount = 0
    }

    function handleError(err) {
        cleanup({ recycle: false, dispose: true })
        reject(new Error('Synthesis worker error: ' + (err.message || 'Unknown error')))
    }

    function cleanup({ recycle = false, dispose = false } = {}) {
        busy = false
        activeTaskType = null
        clearTimeout(timer)
        currentWorker.removeEventListener('message', handleMessage)
        currentWorker.removeEventListener('error', handleError)

        if (dispose) {
            disposeWorker()
        } else if (recycle) {
            maybeRecycleWorker(currentWorker)
        }

        if (pendingSynthesizeTask) {
            var nextSynth = pendingSynthesizeTask
            pendingSynthesizeTask = null
            runWorkerTask('synthesize', nextSynth.verilogCode, nextSynth.onProgress, nextSynth.options)
                .then(nextSynth.resolve, nextSynth.reject)
            return
        }

        if (pendingLintTasks.length > 0) {
            var next = pendingLintTasks.shift()
            runWorkerTask('lint', next.verilogCode, next.onProgress, next.options)
                .then(next.resolve, next.reject)
        }
    }

    currentWorker.addEventListener('message', handleMessage)
    currentWorker.addEventListener('error', handleError)

    timer = setTimeout(() => {
        cleanup({ recycle: false, dispose: true })
        var opName = type === 'lint' ? 'Verilog validation' : 'Verilog synthesis'
        var error = new Error(
            opName + ' timed out after ' + (timeoutMs / 1000) + ' seconds'
        )
        error.name = 'SynthesisTimeoutError'
        reject(error)
    }, timeoutMs)

    try {
        currentWorker.postMessage({ type, code: verilogCode, id: id })
    } catch (err) {
        cleanup({ recycle: false, dispose: false })
        reject(new Error('Failed to send code to synthesis worker: ' + err.message))
    }
}

// abort + reset the worker if synthesis runs longer (default 30s).
export function synthesizeVerilog(verilogCode, onProgress, options = {}) {
    return runWorkerTask('synthesize', verilogCode, onProgress, options)
}

// In-browser WebAssembly linting & syntax verification via YoWASP Yosys
export function validateVerilog(verilogCode, onProgress, options = {}) {
    return runWorkerTask('lint', verilogCode, onProgress, options)
}
