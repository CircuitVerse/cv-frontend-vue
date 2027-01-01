import { describe, test, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import simulator from '#/pages/simulatorHandler.vue';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';
import { setup } from '../src/setup';
import { newCircuit, switchCircuit } from '../src/circuit';
import { backUp, scheduleBackup } from '../src/data/backupCircuit';
import undo from '../src/data/undo';
import redo from '../src/data/redo';
import load from '../src/data/load';
import { generateSaveData } from '../src/data/save';
import {
    carryOverInstanceState,
    getRamRuntimeId,
    linkInstanceToDefinition,
    recordRamBackup,
    restoreRamStateOnRedo,
    restoreRamStateOnUndo,
    startRamWidthRevision,
} from '../src/data/ramState';
import { copy, cut, paste } from '../src/events';
import Input from '../src/modules/Input';
import SubCircuit from '../src/subcircuit';
import RAM from '../src/sequential/RAM';
import EEPROM from '../src/sequential/EEPROM';
import AndGate from '../src/modules/AndGate';

vi.mock('codemirror', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        fromTextArea: vi.fn(() => ({ setValue: () => {} })),
    };
});

vi.mock('codemirror-editor-vue3', () => ({
    defineSimpleMode: vi.fn(),
}));

function createSparseArray(length) {
    const data = [];
    data.length = length;
    return data;
}

// Scope IDs are random numbers, so inspect RAM entries rather than the whole string.
function expectNoRamData(json) {
    const parsed = JSON.parse(json);
    const rams = [parsed, ...(parsed.scopes ?? [])].flatMap((scope) => scope.RAM ?? []);
    expect(rams.length).toBeGreaterThan(0);
    for (const ram of rams) {
        expect(ram).not.toHaveProperty('data');
        expect(ram.customData).not.toHaveProperty('data');
        expect(ram.customData).not.toHaveProperty('values');
        expect(ram.customData.constructorParamaters).toHaveLength(3);
    }
}

describe('RAM undo/redo preservation', () => {
    beforeAll(() => {
        const pinia = createPinia();
        setActivePinia(pinia);

        const router = createRouter({
            history: createWebHistory(),
            routes,
        });

        const elem = document.createElement('div');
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

    beforeEach(() => {
        globalScope = newCircuit('RAM Test Circuit');
    });

    test('RAM contents survive undo and redo of unrelated edits across multiple cycles', () => {
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        ram.data[0] = 0x11;
        ram.data[1] = 0x22;
        ram.data[2] = 0x33;
        scheduleBackup(globalScope);

        new AndGate(250, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);
        new AndGate(350, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);

        expect(globalScope.AndGate.length).toBe(2);

        // Undo second gate
        undo(globalScope);
        expect(globalScope.AndGate.length).toBe(1);
        expect(globalScope.RAM[0].data.slice(0, 3)).toEqual([0x11, 0x22, 0x33]);

        // Undo first gate
        undo(globalScope);
        expect(globalScope.AndGate.length).toBe(0);
        expect(globalScope.RAM[0].data.slice(0, 3)).toEqual([0x11, 0x22, 0x33]);

        // Redo both gates
        redo(globalScope);
        expect(globalScope.AndGate.length).toBe(1);
        expect(globalScope.RAM[0].data.slice(0, 3)).toEqual([0x11, 0x22, 0x33]);

        redo(globalScope);
        expect(globalScope.AndGate.length).toBe(2);
        expect(globalScope.RAM[0].data.slice(0, 3)).toEqual([0x11, 0x22, 0x33]);
    });

    test('two RAMs with identical coordinates and dimensions never swap or share contents', () => {
        const ram1 = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        const ram2 = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        ram1.data[0] = 11;
        ram1.data[1] = 22;
        ram2.data[0] = 33;
        ram2.data[1] = 44;
        scheduleBackup(globalScope);

        new AndGate(250, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);

        undo(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([11, 22]);
        expect(globalScope.RAM[1].data.slice(0, 2)).toEqual([33, 44]);

        redo(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([11, 22]);
        expect(globalScope.RAM[1].data.slice(0, 2)).toEqual([33, 44]);
    });

    test('deleting the first of multiple identical RAMs preserves second RAM and restores first on undo', () => {
        const ram1 = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        const ram2 = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        const ram3 = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        ram1.data[0] = 10;
        ram2.data[0] = 20;
        ram3.data[0] = 30;
        scheduleBackup(globalScope);

        // Delete the first RAM
        ram1.delete();
        scheduleBackup(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data[0]).toBe(20);
        expect(globalScope.RAM[1].data[0]).toBe(30);

        // Delete the new first RAM (former ram2)
        globalScope.RAM[0].delete();
        scheduleBackup(globalScope);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(30);

        // Undo second deletion: ram2 and ram3 must have their own data
        undo(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data[0]).toBe(20);
        expect(globalScope.RAM[1].data[0]).toBe(30);

        // Undo first deletion: ram1, ram2, ram3 all have their own data
        undo(globalScope);
        expect(globalScope.RAM.length).toBe(3);
        expect(globalScope.RAM[0].data[0]).toBe(10);
        expect(globalScope.RAM[1].data[0]).toBe(20);
        expect(globalScope.RAM[2].data[0]).toBe(30);

        // Redo first deletion: ram2 and ram3 keep their own data
        redo(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data[0]).toBe(20);
        expect(globalScope.RAM[1].data[0]).toBe(30);
    });

    test('undoing and redoing RAM creation preserves data loaded prior to undo', () => {
        scheduleBackup(globalScope); // Empty circuit backup

        const ram = new RAM(120, 140, globalScope, 'RIGHT', 8, 10);
        ram.data[0] = 77;
        ram.data[1] = 88;
        scheduleBackup(globalScope);

        undo(globalScope);
        expect(globalScope.RAM.length).toBe(0);

        redo(globalScope);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([77, 88]);
    });

    test('moving a RAM preserves its contents across undo and redo', () => {
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        ram.data[0] = 55;
        ram.data[1] = 66;
        scheduleBackup(globalScope);

        ram.x = 300;
        ram.y = 220;
        scheduleBackup(globalScope);

        undo(globalScope);
        expect(globalScope.RAM[0].x).toBe(100);
        expect(globalScope.RAM[0].y).toBe(100);
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([55, 66]);

        redo(globalScope);
        expect(globalScope.RAM[0].x).toBe(300);
        expect(globalScope.RAM[0].y).toBe(220);
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([55, 66]);
    });

    test('width changes and reset still clear data and are not overwritten by stale snapshots', () => {
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        ram.data[0] = 99;
        scheduleBackup(globalScope);

        ram.newBitWidth(16);
        expect(ram.data[0]).toBeUndefined();
        scheduleBackup(globalScope);

        ram.data[0] = 0x1234;
        ram.changeAddressWidth(4);
        expect(ram.data.length).toBe(16);
        expect(ram.data[0]).toBeUndefined();

        // Explicit reset followed by unrelated edit + undo keeps RAM cleared
        ram.data[0] = 42;
        scheduleBackup(globalScope);
        globalScope.RAM[0].clearData();
        new AndGate(250, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);

        undo(globalScope);
        expect(globalScope.RAM[0].data[0]).toBeUndefined();
    });

    test('project JSON and clipboard contain no RAM data or runtime identity, and paste creates distinct RAMs', async () => {
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        ram.data[0] = 111;
        ram.data[1] = 222;
        const originalId = getRamRuntimeId(ram);
        scheduleBackup(globalScope);

        const backupJson = JSON.stringify(backUp(globalScope));
        expect(backupJson).not.toContain('runtimeId');
        expectNoRamData(backupJson);

        const saveJson = await generateSaveData('RamTestProject', false);
        expect(typeof saveJson).toBe('string');
        expect(saveJson).not.toContain('runtimeId');
        expectNoRamData(saveJson);

        const clipboardJson = copy([globalScope.RAM[0]], false);
        expect(clipboardJson).toBeDefined();
        expect(clipboardJson).not.toContain('runtimeId');
        expectNoRamData(clipboardJson);

        // Original RAM retains its data and runtime identity after copy()
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([111, 222]);
        expect(getRamRuntimeId(globalScope.RAM[0])).toBe(originalId);

        // Pasted RAM has empty data and a distinct runtime identity
        paste(clipboardJson);
        expect(globalScope.RAM.length).toBe(2);
        const pastedRam = globalScope.RAM[1];
        expect(pastedRam.data[0]).toBeUndefined();
        expect(getRamRuntimeId(pastedRam)).not.toBe(getRamRuntimeId(globalScope.RAM[0]));

        pastedRam.data[0] = 123;
        expect(globalScope.RAM[0].data[0]).toBe(111);
    });

    test('cutting a RAM and undoing restores original RAM contents, and clearing backups resets alignment cleanly', () => {
        const ram1 = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        const ram2 = new RAM(200, 100, globalScope, 'RIGHT', 8, 10);
        ram1.data[0] = 15;
        ram2.data[0] = 25;
        scheduleBackup(globalScope);

        const cutJson = cut([ram1]);
        expect(cutJson).toBeDefined();
        expectNoRamData(cutJson);
        scheduleBackup(globalScope);

        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(25);

        undo(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data[0]).toBe(15);
        expect(globalScope.RAM[1].data[0]).toBe(25);

        // Simulate external backup clearing (e.g. subcircuit layout rebuild)
        globalScope.backups = [];
        scheduleBackup(globalScope);
        new AndGate(350, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);
        undo(globalScope);
        expect(globalScope.AndGate.length).toBe(0);
        expect(globalScope.RAM[0].data[0]).toBe(15);
        expect(globalScope.RAM[1].data[0]).toBe(25);
    });

    test('old saved projects without runtime identity load normally and EEPROM behavior is unchanged', () => {
        new RAM(100, 100, globalScope, 'RIGHT', 8, 4);
        const eeprom = new EEPROM(250, 100, globalScope, 'RIGHT', 8, 4);
        eeprom.data[0] = 7;
        eeprom.data[1] = 8;
        scheduleBackup(globalScope);

        const projectData = {
            name: 'LegacyProject',
            scopes: [backUp(globalScope)],
        };
        // Legacy project has no runtime IDs and RAM has no data, while EEPROM persists data
        expect(projectData.scopes[0].RAM.length).toBe(1);
        expect(projectData.scopes[0].EEPROM[0].customData.constructorParamaters[3].slice(0, 2)).toEqual([7, 8]);

        load(projectData);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBeUndefined();
        expect(globalScope.EEPROM.length).toBe(1);
        expect(globalScope.EEPROM[0].data.slice(0, 2)).toEqual([7, 8]);

        // Undo/redo preserves EEPROM data as before
        new AndGate(400, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);
        undo(globalScope);
        expect(globalScope.EEPROM[0].data.slice(0, 2)).toEqual([7, 8]);
        redo(globalScope);
        expect(globalScope.EEPROM[0].data.slice(0, 2)).toEqual([7, 8]);
    });

    test('two undos and two redos across a width change keep written data', () => {
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        scheduleBackup(globalScope);
        ram.newBitWidth(16);
        scheduleBackup(globalScope);
        ram.data[0] = 0x1234;
        new AndGate(250, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);

        undo(globalScope);
        undo(globalScope);
        redo(globalScope);
        redo(globalScope);
        expect(globalScope.RAM[0].data[0]).toBe(0x1234);
    });

    test('RAM inside a subcircuit instance survives parent undo, redo and deletion', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 10);
        scheduleBackup(child);

        globalScope = parent;
        const instance = new SubCircuit(300, 300, parent, child.id);
        scheduleBackup(parent);
        new AndGate(250, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);
        instance.localScope.RAM[0].data[0] = 66;
        const stored = () => globalScope.SubCircuit[0]?.localScope.RAM[0].data[0];

        undo(globalScope);
        expect(stored()).toBe(66);
        redo(globalScope);
        expect(stored()).toBe(66);

        globalScope.SubCircuit[0].localScope.RAM[0].data[0] = 67;
        globalScope.SubCircuit[0].delete();
        scheduleBackup(globalScope);
        undo(globalScope);
        expect(stored()).toBe(67);
    });

    test('a new child RAM does not stop parent RAM from being restored', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 10);
        scheduleBackup(child);

        globalScope = parent;
        const ram = new RAM(100, 100, parent, 'RIGHT', 8, 10);
        new SubCircuit(300, 300, parent, child.id);
        scheduleBackup(parent);
        new AndGate(250, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);

        new RAM(200, 200, child, 'RIGHT', 8, 10);
        scheduleBackup(child);
        ram.data[0] = 55;

        undo(globalScope);
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(2);
        expect(globalScope.RAM[0].data[0]).toBe(55);
        redo(globalScope);
        expect(globalScope.RAM[0].data[0]).toBe(55);
    });

    // Parent holds an instance of `definition`, with one later edit to undo.
    function placeInParent(parent, definition) {
        globalScope = parent;
        const instance = new SubCircuit(300, 300, parent, definition.id);
        scheduleBackup(parent);
        new AndGate(250, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);
        return instance;
    }

    test.each([
        ['gains a RAM', (child) => new RAM(200, 200, child, 'RIGHT', 8, 10)],
        ['loses an earlier RAM', (child) => child.RAM[0].delete()],
    ])('surviving child RAM keeps its data when the definition %s', (_, change) => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 10);
        new RAM(150, 150, child, 'RIGHT', 8, 10);
        scheduleBackup(child);
        const instance = placeInParent(parent, child);
        instance.localScope.RAM[1].data[0] = 22;
        const survivorId = getRamRuntimeId(instance.localScope.RAM[1]);

        change(child);
        scheduleBackup(child);
        const survivor = () => globalScope.SubCircuit[0].localScope.RAM.find(
            (ram) => getRamRuntimeId(ram) === survivorId
        );

        undo(globalScope);
        expect(survivor()?.data[0]).toBe(22);
        redo(globalScope);
        expect(survivor()?.data[0]).toBe(22);
    });

    test('removing the first nested instance keeps the survivor contents', () => {
        const parent = globalScope;
        const leaf = newCircuit('Leaf');
        new Input(50, 50, leaf, 'RIGHT', 1);
        new RAM(100, 100, leaf, 'RIGHT', 8, 10);
        scheduleBackup(leaf);
        const wrapper = newCircuit('Wrapper');
        globalScope = wrapper;
        new Input(50, 50, wrapper, 'RIGHT', 1);
        new SubCircuit(200, 200, wrapper, leaf.id);
        new SubCircuit(400, 400, wrapper, leaf.id);
        scheduleBackup(wrapper);
        const instance = placeInParent(parent, wrapper);
        const [a, b] = instance.localScope.SubCircuit;
        a.localScope.RAM[0].data[0] = 11;
        b.localScope.RAM[0].data[0] = 22;
        const survivorId = getRamRuntimeId(b.localScope.RAM[0]);

        wrapper.SubCircuit[0].delete();
        scheduleBackup(wrapper);
        const survivor = () => globalScope.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM[0];

        for (const step of [undo, redo]) {
            step(globalScope);
            expect(survivor().data[0]).toBe(22);
            expect(getRamRuntimeId(survivor())).toBe(survivorId);
        }
    });

    // Edits `child` from its own tab, then returns and resets the parent.
    function editChildThenReset(parent, child, edit) {
        switchCircuit(child.id);
        edit();
        scheduleBackup(child);
        child.timeStamp = Date.now() + 1000;
        switchCircuit(parent.id);
        parent.reset();
    }

    test.each([
        ['a RAM', (child) => new RAM(200, 200, child, 'RIGHT', 8, 10)],
        ['a nested subcircuit', (child, leaf) => new SubCircuit(400, 400, child, leaf.id)],
    ])('instance RAM survives a reset rebuild that adds %s', (_, add) => {
        const parent = globalScope;
        const leaf = newCircuit('Leaf');
        new Input(50, 50, leaf, 'RIGHT', 1);
        new RAM(100, 100, leaf, 'RIGHT', 8, 10);
        scheduleBackup(leaf);
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 10);
        scheduleBackup(child);
        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 22;
        const oldLocalScope = instance.localScope;

        editChildThenReset(parent, child, () => add(child, leaf));
        expect(instance.localScope).not.toBe(oldLocalScope);
        expect(instance.localScope.RAM[0].data[0]).toBe(22);

        // Written to the element that the older parent backups do not know about.
        const added = () => {
            const local = globalScope.SubCircuit[0].localScope;
            return local.RAM[1] ?? local.SubCircuit[0].localScope.RAM[0];
        };
        added().data[0] = 33;
        const addedId = getRamRuntimeId(added());

        for (const step of [undo, redo]) {
            step(globalScope);
            expect(globalScope.SubCircuit[0].localScope.RAM[0].data[0]).toBe(22);
            expect(added().data[0]).toBe(33);
            expect(getRamRuntimeId(added())).toBe(addedId);
        }
    });

    describe.each([
        ['bit width', 'newBitWidth', 16, 8],
        ['address width', 'changeAddressWidth', 4, 10],
    ])('instance RAM after a definition %s round trip', (_, method, other, original) => {
        test.each([
            ['undoing the edit', true, true, 22],
            ['undoing the edit without a reset in between', true, false, 22],
            ['editing it back by hand', false, true, undefined],
            ['editing it back by hand without a reset in between', false, false, undefined],
        ])('%s', (__, useUndo, resetBetween, expected) => {
            const parent = globalScope;
            const child = newCircuit('Child');
            new Input(50, 50, child, 'RIGHT', 1);
            new RAM(100, 100, child, 'RIGHT', 8, 10);
            scheduleBackup(child);
            const instance = placeInParent(parent, child);
            instance.localScope.RAM[0].data[0] = 22;

            let time = Date.now();
            const resetParent = () => {
                globalScope.timeStamp = time += 1000;
                switchCircuit(parent.id);
                parent.reset();
                switchCircuit(child.id);
            };
            switchCircuit(child.id);
            globalScope.RAM[0][method](other);
            scheduleBackup(globalScope);
            if (resetBetween) resetParent();
            if (useUndo) {
                undo(globalScope);
            } else {
                globalScope.RAM[0][method](original);
                scheduleBackup(globalScope);
            }
            resetParent();
            switchCircuit(parent.id);

            // Restored by the rebuild itself, and safe from a later write.
            expect(instance.localScope.RAM[0].data[0]).toBe(expected);
            instance.localScope.RAM[0].data[1] = 7;

            for (const step of [undo, redo]) {
                step(globalScope);
                const { data } = globalScope.SubCircuit[0].localScope.RAM[0];
                expect([data[0], data[1]]).toEqual([expected, 7]);
            }
        });
    });

    test('an explicit clear of instance RAM is not reverted by undo', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 10);
        scheduleBackup(child);
        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 22;
        scheduleBackup(parent);
        new AndGate(350, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);
        instance.localScope.RAM[0].clearData();

        undo(globalScope);
        expect(globalScope.SubCircuit[0].localScope.RAM[0].data[0]).toBeUndefined();
    });

    test('undoing the removal of a definition RAM restores it on rebuild', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 10);
        scheduleBackup(child);
        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 22;

        let time = Date.now();
        const inChild = (edit) => {
            switchCircuit(child.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            parent.reset();
        };
        inChild(() => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });
        expect(instance.localScope.RAM).toHaveLength(0);
        inChild(() => undo(globalScope));
        expect(instance.localScope.RAM[0].data[0]).toBe(22);
    });

    test('sparse RAM snapshots restore populated addresses, preserve zero, and clear stale values', () => {
        const ramSize = 1 << 20;
        const originalScope = { RAM: [], SubCircuit: [], backups: [], history: [] };
        const originalData = createSparseArray(ramSize);
        originalData[0] = 0;
        originalData[3] = 255;
        originalData[ramSize - 1] = 1234567890;
        const ram = {
            objectType: 'RAM',
            scope: originalScope,
            bitWidth: 32,
            addressWidth: 20,
            data: originalData,
        };
        originalScope.RAM.push(ram);
        originalScope.backups.push('b0');
        recordRamBackup(originalScope, true);
        originalScope.backups.push('b1');
        recordRamBackup(originalScope, true);

        const rebuiltScope = {
            RAM: [],
            SubCircuit: [],
            backups: originalScope.backups.slice(),
            history: [],
        };
        const staleData = createSparseArray(ramSize);
        staleData[0] = 7;
        staleData[1] = 77;
        staleData[3] = 12;
        staleData[ramSize - 1] = 5;
        const rebuiltRam = {
            objectType: 'RAM',
            scope: rebuiltScope,
            bitWidth: 32,
            addressWidth: 20,
            data: staleData,
        };
        rebuiltScope.RAM.push(rebuiltRam);

        restoreRamStateOnUndo(originalScope, rebuiltScope);
        expect(rebuiltRam.data.length).toBe(ramSize);
        expect(rebuiltRam.data[0]).toBe(0);
        expect(rebuiltRam.data[3]).toBe(255);
        expect(rebuiltRam.data[ramSize - 1]).toBe(1234567890);
        expect(rebuiltRam.data[1]).toBeUndefined();
        expect(1 in rebuiltRam.data).toBe(false);
        expect(2 in rebuiltRam.data).toBe(false);

        const redoneScope = {
            RAM: [],
            SubCircuit: [],
            backups: rebuiltScope.backups.slice(),
            history: [],
        };
        const redoneData = createSparseArray(ramSize);
        redoneData[5] = 42;
        const redoneRam = {
            objectType: 'RAM',
            scope: redoneScope,
            bitWidth: 32,
            addressWidth: 20,
            data: redoneData,
        };
        redoneScope.RAM.push(redoneRam);

        restoreRamStateOnRedo(rebuiltScope, redoneScope);
        expect(redoneRam.data.length).toBe(ramSize);
        expect(redoneRam.data[0]).toBe(0);
        expect(redoneRam.data[3]).toBe(255);
        expect(redoneRam.data[ramSize - 1]).toBe(1234567890);
        expect(redoneRam.data[5]).toBeUndefined();
        expect(5 in redoneRam.data).toBe(false);
    });

    test('sparse snapshot detects equal-length content changes for a width', () => {
        const scope = { RAM: [], SubCircuit: [], backups: [], history: [] };
        const ram = {
            objectType: 'RAM',
            scope,
            bitWidth: 8,
            addressWidth: 10,
            data: createSparseArray(1 << 10),
        };
        ram.data[0] = 1;
        ram.data[5] = 200;
        scope.RAM.push(ram);
        scope.backups.push('b0');
        recordRamBackup(scope, true);

        startRamWidthRevision(ram);
        ram.bitWidth = 16;
        ram.data = createSparseArray(1 << 10);
        scope.backups.push('b1');
        recordRamBackup(scope, true);

        ram.data[0] = 0;
        ram.data[5] = 99;
        scope.backups.push('b2');
        recordRamBackup(scope, true);

        startRamWidthRevision(ram);
        ram.bitWidth = 32;
        ram.data = createSparseArray(1 << 10);
        scope.backups.push('b3');
        recordRamBackup(scope, true);

        const rebuiltScope = {
            RAM: [],
            SubCircuit: [],
            backups: scope.backups.slice(),
            history: [],
        };
        const staleData = createSparseArray(1 << 10);
        staleData[0] = 7;
        staleData[1] = 77;
        staleData[5] = 12;
        const rebuiltRam = {
            objectType: 'RAM',
            scope: rebuiltScope,
            bitWidth: 16,
            addressWidth: 10,
            data: staleData,
        };
        rebuiltScope.RAM.push(rebuiltRam);

        restoreRamStateOnUndo(scope, rebuiltScope);
        expect(rebuiltRam.data.length).toBe(1 << 10);
        expect(rebuiltRam.data[0]).toBe(0);
        expect(rebuiltRam.data[5]).toBe(99);
        expect(rebuiltRam.data[1]).toBeUndefined();
        expect(1 in rebuiltRam.data).toBe(false);
        expect(2 in rebuiltRam.data).toBe(false);
    });

    test('width changes preserve sparse RAM snapshots including zero through undo and redo', () => {
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        ram.data[0] = 0;
        ram.data[5] = 200;
        scheduleBackup(globalScope);

        ram.newBitWidth(16);
        expect(ram.data[0]).toBeUndefined();
        scheduleBackup(globalScope);

        undo(globalScope);
        expect(globalScope.RAM[0].bitWidth).toBe(8);
        expect(globalScope.RAM[0].data[0]).toBe(0);
        expect(globalScope.RAM[0].data[5]).toBe(200);
        expect(globalScope.RAM[0].data[1]).toBeUndefined();

        redo(globalScope);
        expect(globalScope.RAM[0].bitWidth).toBe(16);
        expect(globalScope.RAM[0].data[0]).toBeUndefined();
        expect(globalScope.RAM[0].data[5]).toBeUndefined();
    });

    test('nested sparse RAM restoration preserves zero values and holes', () => {
        const parent = globalScope;
        const child = newCircuit('Sparse Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        globalScope = parent;
        const instance = new SubCircuit(300, 300, parent, child.id);
        scheduleBackup(parent);
        instance.localScope.RAM[0].data[0] = 0;
        instance.localScope.RAM[0].data[7] = 77;
        instance.delete();
        scheduleBackup(parent);

        undo(parent);
        const restored = globalScope.SubCircuit[0].localScope.RAM[0].data;
        expect(restored.length).toBe(16);
        expect(restored[0]).toBe(0);
        expect(restored[7]).toBe(77);
        expect(restored[1]).toBeUndefined();
        expect(1 in restored).toBe(false);
        expect(2 in restored).toBe(false);
    });

    test('detached state records preserve updated RAM contents across repeated same-width rebuilds', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 0;
        instance.localScope.RAM[0].data[2] = 10;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);

        editChildThenReset(parent, child, () => new AndGate(250, 100, child, 'RIGHT', 2, 1));
        expect(getRamRuntimeId(instance.localScope.RAM[0])).toBe(ramId);
        expect(instance.localScope.RAM[0].data[0]).toBe(0);
        expect(instance.localScope.RAM[0].data[2]).toBe(10);

        instance.localScope.RAM[0].data[2] = 99;
        instance.localScope.RAM[0].data[5] = 42;
        editChildThenReset(parent, child, () => new AndGate(300, 100, child, 'RIGHT', 2, 1));

        const rebuilt = instance.localScope.RAM[0];
        expect(getRamRuntimeId(rebuilt)).toBe(ramId);
        expect(rebuilt.data[0]).toBe(0);
        expect(rebuilt.data[2]).toBe(99);
        expect(rebuilt.data[5]).toBe(42);
        expect(1 in rebuilt.data).toBe(false);
    });

    test('temporarily removed RAM and nested SubCircuit recover state after multiple intermediate rebuilds', () => {
        const parent = globalScope;
        const leaf = newCircuit('Leaf');
        new Input(50, 50, leaf, 'RIGHT', 1);
        new RAM(100, 100, leaf, 'RIGHT', 8, 4);
        scheduleBackup(leaf);

        const child = newCircuit('Child');
        globalScope = child;
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        new SubCircuit(250, 250, child, leaf.id);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 0;
        instance.localScope.RAM[0].data[3] = 55;
        instance.localScope.SubCircuit[0].localScope.RAM[0].data[1] = 88;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);
        const nestedRamId = getRamRuntimeId(instance.localScope.SubCircuit[0].localScope.RAM[0]);

        let time = Date.now() + 2000;
        const inChild = (edit) => {
            switchCircuit(child.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            parent.reset();
        };

        inChild(() => {
            globalScope.RAM[0].delete();
            globalScope.SubCircuit[0].delete();
            scheduleBackup(globalScope);
        });
        expect(instance.localScope.RAM).toHaveLength(0);
        expect(instance.localScope.SubCircuit).toHaveLength(0);

        // An unrelated edit/rebuild while both elements are absent.
        inChild(() => {
            new AndGate(350, 100, globalScope, 'RIGHT', 2, 1);
            scheduleBackup(globalScope);
        });
        expect(instance.localScope.RAM).toHaveLength(0);
        expect(instance.localScope.SubCircuit).toHaveLength(0);

        // Undo the unrelated edit and the deletions in the definition, then rebuild.
        inChild(() => undo(globalScope));
        inChild(() => undo(globalScope));

        expect(instance.localScope.RAM).toHaveLength(1);
        expect(instance.localScope.SubCircuit).toHaveLength(1);
        expect(getRamRuntimeId(instance.localScope.RAM[0])).toBe(ramId);
        expect(instance.localScope.RAM[0].data[0]).toBe(0);
        expect(instance.localScope.RAM[0].data[3]).toBe(55);
        expect(1 in instance.localScope.RAM[0].data).toBe(false);
        expect(getRamRuntimeId(instance.localScope.SubCircuit[0].localScope.RAM[0])).toBe(nestedRamId);
        expect(instance.localScope.SubCircuit[0].localScope.RAM[0].data[1]).toBe(88);
    });

    test('multiple unlinked RAM and SubCircuit elements do not collide or leak detached state', () => {
        const parent = { RAM: [], SubCircuit: [], backups: [], history: [] };
        const defRam = { objectType: 'RAM', bitWidth: 8, addressWidth: 4, data: createSparseArray(16) };
        const definition = { RAM: [defRam], SubCircuit: [] };

        const makeRam = (val) => {
            const data = createSparseArray(16);
            if (val !== undefined) data[0] = val;
            return { objectType: 'RAM', bitWidth: 8, addressWidth: 4, data };
        };

        const prevLinkedRam = makeRam(77);
        const prevUnlinkedRamA = makeRam(11);
        const prevUnlinkedRamB = makeRam(22);
        const prevUnlinkedSubNestedRam = makeRam(33);
        const prevUnlinkedSub = { localScope: { RAM: [prevUnlinkedSubNestedRam], SubCircuit: [] } };
        const previous = {
            RAM: [prevLinkedRam, prevUnlinkedRamA, prevUnlinkedRamB],
            SubCircuit: [prevUnlinkedSub],
        };
        // Only index 0 is in `definition`; indices 1..2 and SubCircuit[0] remain unlinked (origin === undefined).
        linkInstanceToDefinition(previous, definition);

        const nextLinkedRam = makeRam();
        const nextUnlinkedRam = makeRam();
        const nextUnlinkedSubNestedRam = makeRam();
        const nextUnlinkedSub = { localScope: { RAM: [nextUnlinkedSubNestedRam], SubCircuit: [] } };
        const next = {
            RAM: [nextLinkedRam, nextUnlinkedRam],
            SubCircuit: [nextUnlinkedSub],
        };
        linkInstanceToDefinition(next, definition);

        carryOverInstanceState(parent, previous, next);

        expect(getRamRuntimeId(nextLinkedRam)).toBe(getRamRuntimeId(prevLinkedRam));
        expect(nextLinkedRam.data[0]).toBe(77);

        expect(getRamRuntimeId(nextUnlinkedRam)).not.toBe(getRamRuntimeId(prevUnlinkedRamA));
        expect(getRamRuntimeId(nextUnlinkedRam)).not.toBe(getRamRuntimeId(prevUnlinkedRamB));
        expect(nextUnlinkedRam.data[0]).toBeUndefined();

        expect(getRamRuntimeId(nextUnlinkedSub)).not.toBe(getRamRuntimeId(prevUnlinkedSub));
        expect(getRamRuntimeId(nextUnlinkedSubNestedRam)).not.toBe(getRamRuntimeId(prevUnlinkedSubNestedRam));
        expect(nextUnlinkedSubNestedRam.data[0]).toBeUndefined();
    });

    test.each([
        ['undo', (p) => undo(p)],
        ['undo then redo', (p) => { undo(p); redo(p); }],
    ])('retained RAM state survives parent %s while instance localScope is empty', (_, stepParent) => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 0;
        instance.localScope.RAM[0].data[4] = 42;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);

        let time = Date.now() + 2000;
        const inChild = (edit) => {
            switchCircuit(child.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            globalScope.reset();
        };

        // Remove the RAM from the definition so instance.localScope becomes empty.
        inChild(() => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Replace parent scope via undo or undo+redo while localScope is empty.
        stepParent(globalScope);
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Restore the RAM in the definition and rebuild parent.
        inChild(() => undo(globalScope));
        const restored = globalScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(ramId);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[4]).toBe(42);
        expect(1 in restored.data).toBe(false);
    });

    test('retained nested SubCircuit state survives parent undo, redo, and clone scope replacement', () => {
        const parent = globalScope;
        const leaf = newCircuit('Leaf');
        new Input(50, 50, leaf, 'RIGHT', 1);
        new RAM(100, 100, leaf, 'RIGHT', 8, 4);
        scheduleBackup(leaf);

        const wrapper = newCircuit('Wrapper');
        globalScope = wrapper;
        new Input(50, 50, wrapper, 'RIGHT', 1);
        new SubCircuit(200, 200, wrapper, leaf.id);
        scheduleBackup(wrapper);

        const instance = placeInParent(parent, wrapper);
        const nestedRam = instance.localScope.SubCircuit[0].localScope.RAM[0];
        nestedRam.data[0] = 0;
        nestedRam.data[6] = 73;
        const nestedRamId = getRamRuntimeId(nestedRam);

        let time = Date.now() + 2000;
        const inCircuit = (circuit, edit) => {
            switchCircuit(circuit.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            globalScope.reset();
        };

        // Temporarily remove the RAM from Leaf so the nested localScope becomes empty.
        inCircuit(leaf, () => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });
        expect(globalScope.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Trigger parent undo, redo, and a clone (cut/paste) while the nested RAM is absent.
        undo(globalScope);
        redo(globalScope);
        cut([globalScope.AndGate[0]]);
        expect(globalScope.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Restore the RAM in Leaf and rebuild parent.
        inCircuit(leaf, () => undo(globalScope));
        const restored = globalScope.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(nestedRamId);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[6]).toBe(73);
        expect(1 in restored.data).toBe(false);
    });

    test.each([
        ['undo', (p) => undo(p)],
        ['undo, redo, then undo', (p) => { undo(p); redo(p); undo(p); }],
    ])('retained RAM state survives parent SubCircuit deletion and %s while localScope is empty', (_, restoreParent) => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 0;
        instance.localScope.RAM[0].data[5] = 91;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);

        let time = Date.now() + 2000;
        const inChild = (edit) => {
            switchCircuit(child.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            globalScope.reset();
        };

        // Temporarily remove RAM from child so instance.localScope is empty.
        inChild(() => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Delete the SubCircuit instance from parent, then restore it via undo (or undo/redo/undo).
        globalScope.SubCircuit[0].delete();
        scheduleBackup(globalScope);
        expect(globalScope.SubCircuit).toHaveLength(0);

        restoreParent(globalScope);
        expect(globalScope.SubCircuit).toHaveLength(1);
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Restore RAM in child and rebuild parent.
        inChild(() => undo(globalScope));
        const restored = globalScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(ramId);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[5]).toBe(91);
        expect(1 in restored.data).toBe(false);
    });

    test('retained nested SubCircuit state survives parent SubCircuit deletion and undo', () => {
        const parent = globalScope;
        const leaf = newCircuit('Leaf');
        new Input(50, 50, leaf, 'RIGHT', 1);
        new RAM(100, 100, leaf, 'RIGHT', 8, 4);
        scheduleBackup(leaf);

        const wrapper = newCircuit('Wrapper');
        globalScope = wrapper;
        new Input(50, 50, wrapper, 'RIGHT', 1);
        new SubCircuit(200, 200, wrapper, leaf.id);
        scheduleBackup(wrapper);

        const instance = placeInParent(parent, wrapper);
        const nestedRam = instance.localScope.SubCircuit[0].localScope.RAM[0];
        nestedRam.data[0] = 0;
        nestedRam.data[7] = 64;
        const nestedRamId = getRamRuntimeId(nestedRam);

        let time = Date.now() + 2000;
        const inCircuit = (circuit, edit) => {
            switchCircuit(circuit.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            globalScope.reset();
        };

        inCircuit(leaf, () => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });

        globalScope.SubCircuit[0].delete();
        scheduleBackup(globalScope);
        undo(globalScope);
        expect(globalScope.SubCircuit).toHaveLength(1);
        expect(globalScope.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        inCircuit(leaf, () => undo(globalScope));
        const restored = globalScope.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(nestedRamId);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[7]).toBe(64);
    });

    test('deleted-SubCircuit detached state is pruned once history is discarded', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 55;
        const oldRamId = getRamRuntimeId(instance.localScope.RAM[0]);

        let time = Date.now() + 2000;
        const inChild = (edit) => {
            switchCircuit(child.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            globalScope.reset();
        };

        inChild(() => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });

        // Delete the SubCircuit, then clear backups and push a new backup so history is discarded.
        globalScope.SubCircuit[0].delete();
        globalScope.backups = [];
        globalScope.history = [];
        new AndGate(400, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);

        // Restoring the RAM in child and placing a new instance should not reuse the pruned state.
        inChild(() => undo(globalScope));
        const freshInstance = new SubCircuit(300, 300, globalScope, child.id);
        expect(getRamRuntimeId(freshInstance.localScope.RAM[0])).not.toBe(oldRamId);
        expect(freshInstance.localScope.RAM[0].data[0]).toBeUndefined();
    });

    test.each([
        ['bit width', 'newBitWidth', 16, 8, 1024, 1024],
        ['address width', 'changeAddressWidth', 4, 10, 1024, 16],
    ])('unsaved RAM writes before a %s change survive undo and stay cleared on redo', (_, method, nextWidth, origWidth, origLen, nextLen) => {
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 10);
        scheduleBackup(globalScope);

        // Write after the last backup without calling scheduleBackup again.
        ram.data[0] = 0;
        ram.data[5] = 200;
        ram[method](nextWidth);
        scheduleBackup(globalScope);

        undo(globalScope);
        const restored = globalScope.RAM[0];
        expect(restored.bitWidth).toBe(method === 'newBitWidth' ? origWidth : 8);
        expect(restored.addressWidth).toBe(method === 'changeAddressWidth' ? origWidth : 10);
        expect(restored.data.length).toBe(origLen);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[5]).toBe(200);
        expect(1 in restored.data).toBe(false);

        redo(globalScope);
        const redone = globalScope.RAM[0];
        expect(redone.bitWidth).toBe(method === 'newBitWidth' ? nextWidth : 8);
        expect(redone.addressWidth).toBe(method === 'changeAddressWidth' ? nextWidth : 10);
        expect(redone.data.length).toBe(nextLen);
        expect(redone.data[0]).toBeUndefined();
        expect(redone.data[5]).toBeUndefined();

        // Manually editing width back does not resurrect the earlier revision's contents.
        redone[method](origWidth);
        expect(redone.data[0]).toBeUndefined();
        expect(redone.data[5]).toBeUndefined();
    });

    test('large sparse RAM snapshots avoid full-array copies and preserve empty arrays', () => {
        const scope = { RAM: [], SubCircuit: [], backups: [], history: [] };
        const ramSize = 1 << 20;
        const data = createSparseArray(ramSize);
        data[0] = 0;
        data[17] = 9;
        data[ramSize - 1] = 5;
        data.slice = () => {
            throw new Error('sparse snapshot must not copy the whole array');
        };
        const ram = { objectType: 'RAM', scope, bitWidth: 16, addressWidth: 20, data };
        const emptyData = createSparseArray(16);
        const emptyRam = { objectType: 'RAM', scope, bitWidth: 8, addressWidth: 4, data: emptyData };
        scope.RAM.push(ram, emptyRam);
        scope.backups.push('b0');
        recordRamBackup(scope, true);
        scope.backups.push('b1');
        recordRamBackup(scope, true);

        const rebuiltScope = {
            RAM: [],
            SubCircuit: [],
            backups: scope.backups.slice(),
            history: [],
        };
        const rebuiltRam = {
            objectType: 'RAM',
            scope: rebuiltScope,
            bitWidth: 16,
            addressWidth: 20,
            data: createSparseArray(ramSize),
        };
        const rebuiltEmptyRam = {
            objectType: 'RAM',
            scope: rebuiltScope,
            bitWidth: 8,
            addressWidth: 4,
            data: createSparseArray(16),
        };
        rebuiltScope.RAM.push(rebuiltRam, rebuiltEmptyRam);

        restoreRamStateOnUndo(scope, rebuiltScope);
        expect(rebuiltRam.data.length).toBe(ramSize);
        expect(rebuiltRam.data[0]).toBe(0);
        expect(rebuiltRam.data[17]).toBe(9);
        expect(rebuiltRam.data[ramSize - 1]).toBe(5);
        expect(1 in rebuiltRam.data).toBe(false);
        expect(rebuiltEmptyRam.data.length).toBe(16);
        expect(Object.keys(rebuiltEmptyRam.data)).toHaveLength(0);
    });

    test('retained RAM state survives undo past SubCircuit creation and redo', () => {
        const parent = globalScope;
        scheduleBackup(parent);
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 0;
        instance.localScope.RAM[0].data[4] = 42;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);

        let time = Date.now() + 2000;
        const inChild = (edit) => {
            switchCircuit(child.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            globalScope.reset();
        };
        // Remove the RAM from the definition so the instance localScope is empty.
        inChild(() => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Undo past SubCircuit creation so the instance is gone, then redo it back.
        undo(globalScope);
        undo(globalScope);
        expect(globalScope.SubCircuit).toHaveLength(0);
        redo(globalScope);
        expect(globalScope.SubCircuit).toHaveLength(1);
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Restore the RAM in the definition and rebuild parent.
        inChild(() => undo(globalScope));
        const restored = globalScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(ramId);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[4]).toBe(42);
        expect(1 in restored.data).toBe(false);
    });

    test('detached instance RAM width snapshots survive an unrelated parent backup', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        scheduleBackup(child);

        globalScope = parent;
        new SubCircuit(300, 300, parent, child.id);
        scheduleBackup(parent);

        let time = Date.now() + 2000;
        let childScope = child;

        // Add an 8-bit RAM to the definition and rebuild the parent instance.
        globalScope = childScope;
        new RAM(100, 100, childScope, 'RIGHT', 8, 10);
        scheduleBackup(childScope);
        childScope.timeStamp = time += 1000;
        globalScope = parent;
        parent.reset();
        const ram = () => parent.SubCircuit[0].localScope.RAM[0];
        ram().data[0] = 22;
        const ramId = getRamRuntimeId(ram());

        // Change the definition RAM to 16-bit and rebuild the parent instance.
        childScope.RAM[0].newBitWidth(16);
        scheduleBackup(childScope);
        childScope.timeStamp = time += 1000;
        parent.reset();
        expect(ram().bitWidth).toBe(16);
        ram().data[0] = 33;

        // Delete the definition RAM and rebuild the parent instance.
        childScope.RAM[0].delete();
        scheduleBackup(childScope);
        childScope.timeStamp = time += 1000;
        parent.reset();
        expect(parent.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // An unrelated parent backup prunes snapshots of IDs absent from backups.
        new AndGate(250, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);

        // Undo the deletion in the definition and rebuild: the 16-bit value returns.
        globalScope = childScope;
        undo(childScope);
        childScope = globalScope;
        childScope.timeStamp = time += 1000;
        globalScope = parent;
        parent.reset();
        const restored16 = parent.SubCircuit[0].localScope.RAM[0];
        expect(restored16.bitWidth).toBe(16);
        expect(restored16.data[0]).toBe(33);
        expect(getRamRuntimeId(restored16)).toBe(ramId);

        // Undo the width change and rebuild: the original 8-bit value returns.
        globalScope = childScope;
        undo(childScope);
        childScope = globalScope;
        childScope.timeStamp = time += 1000;
        globalScope = parent;
        parent.reset();
        const restored8 = parent.SubCircuit[0].localScope.RAM[0];
        expect(restored8.bitWidth).toBe(8);
        expect(restored8.data[0]).toBe(22);
        expect(getRamRuntimeId(restored8)).toBe(ramId);
    });

    test('definition RAM deletion before parent undo keeps live instance RAM identity and value', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 0;
        instance.localScope.RAM[0].data[3] = 42;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);

        // Delete the RAM in the definition without rebuilding the parent instance.
        switchCircuit(child.id);
        globalScope.RAM[0].delete();
        scheduleBackup(globalScope);
        switchCircuit(parent.id);

        // Undo the parent edit before the scheduled instance rebuild.
        undo(parent);
        expect(globalScope.SubCircuit[0].localScope.RAM).toHaveLength(0);

        // Restore the definition RAM and rebuild the parent instance.
        switchCircuit(child.id);
        undo(globalScope);
        globalScope.timeStamp = Date.now() + 5000;
        switchCircuit(parent.id);
        globalScope.reset();

        const restored = globalScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(ramId);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[3]).toBe(42);
        expect(1 in restored.data).toBe(false);
    });

    test('nested subtree is captured only once per backup operation', () => {
        const makeRam = (value) => {
            const data = createSparseArray(16);
            if (value !== undefined) data[0] = value;
            return { objectType: 'RAM', bitWidth: 8, addressWidth: 4, data };
        };
        const leafDefinition = { RAM: [makeRam(0)], SubCircuit: [] };
        const leafRam = makeRam(0);
        const leafInstance = { RAM: [leafRam], SubCircuit: [] };
        linkInstanceToDefinition(leafInstance, leafDefinition);

        const wrapperDefinitionSub = { localScope: leafDefinition };
        const wrapperDefinition = { RAM: [], SubCircuit: [wrapperDefinitionSub] };
        const wrapperSub = { localScope: leafInstance };
        const wrapperInstance = { RAM: [], SubCircuit: [wrapperSub] };
        linkInstanceToDefinition(wrapperInstance, wrapperDefinition);

        const parentSub = { localScope: wrapperInstance };
        const parent = {
            RAM: [],
            SubCircuit: [parentSub],
            backups: [],
            history: [],
        };
        const forEachSpy = vi.spyOn(leafRam.data, 'forEach');
        parent.backups.push('b0');
        recordRamBackup(parent, true);

        // Nested subtree is captured only once per backup operation
        // (snapshotIds populates snapshots; captureScopeState reuses them).
        expect(forEachSpy).toHaveBeenCalledTimes(1);
    });

    test('returning instance RAM restores from retained state when both ID trees lack it', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 22;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);
        scheduleBackup(parent);

        let time = Date.now() + 2000;
        const inChild = (edit) => {
            switchCircuit(child.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            parent.reset();
        };

        inChild(() => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });
        expect(parent.SubCircuit[0].localScope.RAM).toHaveLength(0);

        new AndGate(250, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);
        new AndGate(350, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);

        // Restore the definition RAM without rebuilding the live parent instance.
        switchCircuit(child.id);
        undo(globalScope);
        switchCircuit(parent.id);
        expect(parent.SubCircuit[0].localScope.RAM).toHaveLength(0);

        undo(parent);
        const restored = globalScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(ramId);
        expect(restored.data[0]).toBe(22);
        expect(1 in restored.data).toBe(false);
    });

    test('nested returning RAM restores from retained state when both ID trees lack it', () => {
        const parent = globalScope;
        const leaf = newCircuit('Leaf');
        new Input(50, 50, leaf, 'RIGHT', 1);
        new RAM(100, 100, leaf, 'RIGHT', 8, 4);
        scheduleBackup(leaf);

        const wrapper = newCircuit('Wrapper');
        globalScope = wrapper;
        new Input(50, 50, wrapper, 'RIGHT', 1);
        new SubCircuit(200, 200, wrapper, leaf.id);
        scheduleBackup(wrapper);

        const instance = placeInParent(parent, wrapper);
        const nestedRam = instance.localScope.SubCircuit[0].localScope.RAM[0];
        nestedRam.data[0] = 0;
        nestedRam.data[3] = 44;
        const nestedRamId = getRamRuntimeId(nestedRam);
        scheduleBackup(parent);

        let time = Date.now() + 2000;
        const resetParentFrom = (circuit, edit) => {
            switchCircuit(circuit.id);
            edit();
            globalScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            parent.reset();
        };

        resetParentFrom(leaf, () => {
            globalScope.RAM[0].delete();
            scheduleBackup(globalScope);
        });
        const nestedRams = () =>
            parent.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM;
        expect(nestedRams()).toHaveLength(0);

        new AndGate(250, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);
        new AndGate(350, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);

        switchCircuit(leaf.id);
        undo(globalScope);
        switchCircuit(parent.id);
        expect(nestedRams()).toHaveLength(0);

        undo(parent);
        const restored = globalScope.SubCircuit[0].localScope.SubCircuit[0].localScope.RAM[0];
        expect(getRamRuntimeId(restored)).toBe(nestedRamId);
        expect(restored.data[0]).toBe(0);
        expect(restored.data[3]).toBe(44);
        expect(1 in restored.data).toBe(false);
    });

    test('returning instance RAM uses retained width snapshot when the width differs', () => {
        const parent = globalScope;
        const child = newCircuit('Child');
        new Input(50, 50, child, 'RIGHT', 1);
        new RAM(100, 100, child, 'RIGHT', 8, 4);
        scheduleBackup(child);

        const instance = placeInParent(parent, child);
        instance.localScope.RAM[0].data[0] = 22;
        const ramId = getRamRuntimeId(instance.localScope.RAM[0]);
        scheduleBackup(parent);

        let time = Date.now() + 2000;
        let childScope = child;
        const resetParent = () => {
            childScope.timeStamp = time += 1000;
            switchCircuit(parent.id);
            parent.reset();
        };

        switchCircuit(child.id);
        globalScope.RAM[0].newBitWidth(16);
        scheduleBackup(globalScope);
        resetParent();
        expect(instance.localScope.RAM[0].bitWidth).toBe(16);
        instance.localScope.RAM[0].data[0] = 33;
        scheduleBackup(parent);

        switchCircuit(child.id);
        undo(globalScope);
        childScope = globalScope;
        resetParent();
        expect(instance.localScope.RAM[0].bitWidth).toBe(8);
        expect(instance.localScope.RAM[0].data[0]).toBe(22);
        expect(getRamRuntimeId(instance.localScope.RAM[0])).toBe(ramId);

        // Restore the 16-bit definition, then delete the RAM and rebuild the
        // parent so its retained state is at the 8-bit width.
        switchCircuit(child.id);
        redo(globalScope);
        childScope = globalScope;
        expect(childScope.RAM[0].bitWidth).toBe(16);
        childScope.RAM[0].delete();
        scheduleBackup(childScope);
        resetParent();
        expect(parent.SubCircuit[0].localScope.RAM).toHaveLength(0);

        new AndGate(250, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);
        new AndGate(350, 100, parent, 'RIGHT', 2, 1);
        scheduleBackup(parent);

        switchCircuit(child.id);
        undo(globalScope);
        expect(globalScope.RAM[0].bitWidth).toBe(16);
        switchCircuit(parent.id);
        expect(parent.SubCircuit[0].localScope.RAM).toHaveLength(0);
        undo(parent);

        const restored = globalScope.SubCircuit[0].localScope.RAM[0];
        expect(restored.bitWidth).toBe(16);
        expect(restored.addressWidth).toBe(4);
        expect(restored.data.length).toBe(16);
        expect(restored.data[0]).toBe(33);
        expect(getRamRuntimeId(restored)).toBe(ramId);
    });

    test('clearing circuit backups keeps RAM backup IDs aligned after redo and undo', () => {
        const ramA = new RAM(100, 100, globalScope, 'RIGHT', 8, 4);
        const ramB = new RAM(200, 100, globalScope, 'RIGHT', 8, 4);
        ramA.data[0] = 11;
        ramB.data[0] = 22;
        scheduleBackup(globalScope);

        ramA.delete();
        scheduleBackup(globalScope);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(22);

        undo(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data[0]).toBe(11);
        expect(globalScope.RAM[1].data[0]).toBe(22);

        // Layout change clears backups before redo.
        globalScope.backups = [];
        redo(globalScope);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(22);

        new AndGate(300, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);
        undo(globalScope);
        expect(globalScope.AndGate.length).toBe(0);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(22);
    });

    test('redo without clearing backups keeps RAM backup IDs aligned (control)', () => {
        const ramA = new RAM(100, 100, globalScope, 'RIGHT', 8, 4);
        const ramB = new RAM(200, 100, globalScope, 'RIGHT', 8, 4);
        ramA.data[0] = 11;
        ramB.data[0] = 22;
        scheduleBackup(globalScope);

        ramA.delete();
        scheduleBackup(globalScope);

        undo(globalScope);
        expect(globalScope.RAM.length).toBe(2);

        redo(globalScope);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(22);

        new AndGate(300, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);
        undo(globalScope);
        expect(globalScope.AndGate.length).toBe(0);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(22);
    });

    test('dropped backup IDs do not break RAM B across layout clear and two new backups', () => {
        const ramA = new RAM(100, 100, globalScope, 'RIGHT', 8, 4);
        const ramB = new RAM(200, 100, globalScope, 'RIGHT', 8, 4);
        ramA.data[0] = 11;
        ramB.data[0] = 22;
        scheduleBackup(globalScope);

        ramA.delete();
        scheduleBackup(globalScope);

        undo(globalScope);
        expect(globalScope.RAM.length).toBe(2);
        expect(globalScope.RAM[0].data[0]).toBe(11);
        expect(globalScope.RAM[1].data[0]).toBe(22);

        // Layout change clears parent backups before redo.
        globalScope.backups = [];
        redo(globalScope);
        expect(globalScope.RAM.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(22);

        new AndGate(300, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);
        expect(globalScope.RAM[0].data[0]).toBe(22);

        new AndGate(400, 100, globalScope, 'RIGHT', 2, 1);
        scheduleBackup(globalScope);
        expect(globalScope.RAM[0].data[0]).toBe(22);

        undo(globalScope);
        expect(globalScope.AndGate.length).toBe(1);
        expect(globalScope.RAM[0].data[0]).toBe(22);

        undo(globalScope);
        expect(globalScope.AndGate.length).toBe(0);
        expect(globalScope.RAM[0].data[0]).toBe(22);
    });
});
