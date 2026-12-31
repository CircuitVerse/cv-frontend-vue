import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { simulationArea, clockTime } from '../src/simulationArea'

vi.mock('../src/utils', () => ({ clockTick: vi.fn() }))

describe('changeClockTime', () => {
    let setSpy
    let clearSpy

    beforeEach(() => {
        vi.useFakeTimers()
        simulationArea.ClockInterval = null
        simulationArea.changeClockTime(800)
        setSpy = vi.spyOn(globalThis, 'setInterval')
        clearSpy = vi.spyOn(globalThis, 'clearInterval')
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it.each([
        '',
        'abc',
        null,
        undefined,
        NaN,
        Infinity,
        -100,
        0,
        49,
        2147483648,
    ])('rejects %j and keeps the existing interval', (value) => {
        const interval = simulationArea.ClockInterval

        simulationArea.changeClockTime(value)

        expect(simulationArea.timePeriod).toBe(800)
        expect(clockTime.value).toBe(800)
        expect(simulationArea.ClockInterval).toBe(interval)
        expect(clearSpy).not.toHaveBeenCalled()
        expect(setSpy).not.toHaveBeenCalled()
    })

    it.each([
        [50, 50],
        [2147483647, 2147483647],
        ['50', 50],
        ['1300', 1300],
    ])('accepts %j', (value, expected) => {
        const interval = simulationArea.ClockInterval

        simulationArea.changeClockTime(value)

        expect(simulationArea.timePeriod).toBe(expected)
        expect(clockTime.value).toBe(expected)
        expect(clearSpy).toHaveBeenCalledWith(interval)
        expect(setSpy).toHaveBeenCalledWith(expect.any(Function), expected)
    })

    it('notifies the UI only when the period changes', () => {
        const listener = vi.fn()
        window.addEventListener('clockPeriodChanged', listener)

        simulationArea.changeClockTime(800)
        expect(listener).not.toHaveBeenCalled()

        simulationArea.changeClockTime(1300)
        expect(listener).toHaveBeenCalledTimes(1)

        window.removeEventListener('clockPeriodChanged', listener)
    })

    it('does not restart the timer for the same period', () => {
        simulationArea.changeClockTime(800)

        expect(clearSpy).not.toHaveBeenCalled()
        expect(setSpy).not.toHaveBeenCalled()
    })
})
