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
import { getRamRuntimeId } from '../src/data/ramState';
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
        const ram = new RAM(100, 100, globalScope, 'RIGHT', 8, 4);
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
});
