import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import { routes } from '#/router';
import vuetify from '#/plugins/vuetify';
import simulator from '#/pages/simulator.vue';
import Input from '../src/modules/Input';
import { paste } from '../src/events';

vi.mock('codemirror', async (importOriginal) => ({
    ...(await importOriginal()),
    fromTextArea: vi.fn(() => ({ setValue: () => {} })),
}));

vi.mock('codemirror-editor-vue3', () => ({
    defineSimpleMode: vi.fn(),
}));

const ELEMENT = { x: 200, y: 200 };
const EMPTY = { x: 600, y: 600 };

async function click({ x, y }) {
    const canvas = document.getElementById('simulationArea');
    const position = {
        clientX: x * globalScope.scale + globalScope.ox,
        clientY: y * globalScope.scale + globalScope.oy,
        bubbles: true,
    };
    for (const type of ['mousemove', 'mousedown', 'mouseup']) {
        canvas.dispatchEvent(new MouseEvent(type, position));
        await vi.advanceTimersByTimeAsync(300);
    }
}

// Fires the event the browser raises for Ctrl+C / Ctrl+X
function press(type) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    event.clipboardData = { setData: vi.fn() };
    document.body.dispatchEvent(event);
    return event.clipboardData;
}

const stored = () => localStorage.getItem('clipboardData');

describe('clipboard with nothing selected', () => {
    beforeAll(async () => {
        const pinia = createPinia();
        setActivePinia(pinia);
        const router = createRouter({ history: createWebHistory(), routes });
        const elem = document.body.appendChild(document.createElement('div'));

        global.document.createRange = vi.fn(() => ({
            setEnd: vi.fn(),
            setStart: vi.fn(),
            getBoundingClientRect: vi.fn(() => ({ x: 0, y: 0, width: 0, height: 0 })),
            getClientRects: vi.fn(() => ({ item: () => null, length: 0 })),
        }));

        // Mounting runs setup(), which binds the listeners. Calling it again would bind them twice.
        mount(simulator, { global: { plugins: [pinia, router, i18n, vuetify] }, attachTo: elem });
        await vi.advanceTimersByTimeAsync(1000);

        new Input(ELEMENT.x, ELEMENT.y, globalScope);
        await vi.advanceTimersByTimeAsync(300);
    });

    test.each(['copy', 'cut'])('%s with nothing selected keeps the earlier copy', async (type) => {
        await click(ELEMENT);
        press('copy');
        const copied = stored();
        expect(JSON.parse(copied).Input).toHaveLength(1);

        // Mouse released on empty canvas: nothing is selected
        await click(EMPTY);
        const released = press(type);
        expect(stored()).toBe(copied);
        expect(released.setData).not.toHaveBeenCalled();

        // Mouse still held on empty canvas: the circuit's root counts as selected
        const canvas = document.getElementById('simulationArea');
        const position = {
            clientX: EMPTY.x * globalScope.scale + globalScope.ox,
            clientY: EMPTY.y * globalScope.scale + globalScope.oy,
            bubbles: true,
        };
        canvas.dispatchEvent(new MouseEvent('mousedown', position));
        await vi.advanceTimersByTimeAsync(300);
        const held = press(type);
        canvas.dispatchEvent(new MouseEvent('mouseup', position));
        await vi.advanceTimersByTimeAsync(300);
        expect(stored()).toBe(copied);
        expect(held.setData).not.toHaveBeenCalled();

        // Context menu > Paste reads localStorage
        const before = globalScope.Input.length;
        paste(stored());
        expect(globalScope.Input).toHaveLength(before + 1);
        // The paste lands on EMPTY, so remove it before the next test clicks there
        globalScope.Input.at(-1).delete();
    });

    test('cut with a selection still removes it and stores it', async () => {
        await click(ELEMENT);
        const before = globalScope.Input.length;

        const systemClipboard = press('cut');

        expect(globalScope.Input).toHaveLength(before - 1);
        expect(JSON.parse(stored()).Input).toHaveLength(1);
        expect(systemClipboard.setData).toHaveBeenCalledWith('text/plain', stored());
    });
});
