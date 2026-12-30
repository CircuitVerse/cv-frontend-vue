import {
    describe,
    test,
    expect,
    vi,
    beforeAll,
    afterAll,
    beforeEach,
    afterEach,
} from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import simulator from '#/pages/simulatorHandler.vue';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';
import { setup } from '../src/setup';
import load from '../src/data/load';
import save, {
    generateImage,
    setProjectName,
    getProjectName,
} from '../src/data/save';
import { simulationArea } from '../src/simulationArea';
import { backgroundArea } from '../src/backgroundArea';
import { findDimensions } from '../src/canvasApi';
import { colors } from '../src/themer/themer';
import { verilogModeSet } from '../src/Verilog2CV';
import gatesCircuitData from './circuits/gates-circuitdata.json';

const mockProvideProjectName = vi.fn();
const mockConfirmOption = vi.fn();
const mockUpdateProjectDetail = vi.fn();
const mockDomToJpeg = vi.fn();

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

vi.mock(
    '#/components/helpers/promptComponent/PromptComponent.vue',
    async (importOriginal) => {
        const actual = await importOriginal();
        return {
            ...actual,
            provideProjectName: (...args) => mockProvideProjectName(...args),
        };
    }
);

vi.mock(
    '#/components/helpers/confirmComponent/ConfirmComponent.vue',
    async (importOriginal) => {
        const actual = await importOriginal();
        return {
            ...actual,
            confirmOption: (...args) => mockConfirmOption(...args),
        };
    }
);

vi.mock(
    '#/components/helpers/createNewProject/UpdateProjectDetail.vue',
    async (importOriginal) => {
        const actual = await importOriginal();
        return {
            ...actual,
            UpdateProjectDetail: (...args) => mockUpdateProjectDetail(...args),
        };
    }
);

vi.mock('dom-to-image', () => ({
    default: {
        toJpeg: (...args) => mockDomToJpeg(...args),
    },
}));

describe('save.js image export and non-overlapping online save behavior', () => {
    let pinia;
    let router;
    let wrapper;
    let mountElem;
    let initialFetch;
    let originalFetch;
    let originalImage;
    let originalHref;
    let originalSimContext;
    let originalBgContext;
    let createdAnchors;

    function createSpyContext() {
        return {
            clearRect: vi.fn(),
            fillRect: vi.fn(),
            fillText: vi.fn(),
            strokeRect: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            bezierCurveTo: vi.fn(),
            quadraticCurveTo: vi.fn(),
            stroke: vi.fn(),
            closePath: vi.fn(),
            arc: vi.fn(),
            fill: vi.fn(),
            rect: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
            translate: vi.fn(),
            rotate: vi.fn(),
            scale: vi.fn(),
            clip: vi.fn(),
            setTransform: vi.fn(),
            resetTransform: vi.fn(),
            drawImage: vi.fn(),
            measureText: vi.fn(() => ({ width: 0 })),
            setLineDash: vi.fn(),
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: '',
            textBaseline: '',
        };
    }

    function interceptAnchorCreation() {
        createdAnchors = [];
        const createElement = document.createElement.bind(document);
        vi.spyOn(document, 'createElement').mockImplementation((tagName, ...rest) => {
            const el = createElement(tagName, ...rest);
            if (typeof tagName === 'string' && tagName.toLowerCase() === 'a') {
                el.click = vi.fn();
                vi.spyOn(el, 'dispatchEvent').mockImplementation(() => true);
                createdAnchors.push(el);
            }
            return el;
        });
    }

    beforeAll(async () => {
        pinia = createPinia();
        setActivePinia(pinia);

        router = createRouter({
            history: createWebHistory(),
            routes,
        });

        mountElem = document.createElement('div');
        document.body.appendChild(mountElem);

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
        initialFetch = global.fetch;
        global.fetch = vi.fn(() =>
            Promise.resolve({
                ok: false,
                json: () => Promise.resolve({}),
            })
        );

        wrapper = mount(simulator, {
            global: {
                plugins: [pinia, router, i18n, vuetify],
            },
            attachTo: mountElem,
        });

        setup();
    });

    afterAll(() => {
        wrapper?.unmount();
        mountElem?.remove();
        global.fetch = initialFetch;
    });

    beforeEach(() => {
        originalFetch = global.fetch;
        originalImage = global.Image;
        originalHref = window.location.href;
        originalSimContext = simulationArea.context;
        originalBgContext = backgroundArea.context;
        createdAnchors = [];

        load(gatesCircuitData);
        setProjectName('Test Circuit');

        window.isUserLoggedIn = true;
        window.logixProjectId = undefined;
        verilogModeSet(false);
        localStorage.clear();
        sessionStorage.clear();
        document.cookie = 'cvt=; max-age=0';

        const loadingIcon = document.querySelector('.loadingIcon');
        if (loadingIcon) {
            loadingIcon.style.opacity = '0';
            loadingIcon.style.transition = '';
        }

        const existingMeta = document.querySelector('meta[name="csrf-token"]');
        if (existingMeta) existingMeta.remove();

        mockProvideProjectName.mockReset();
        mockConfirmOption.mockReset();
        mockUpdateProjectDetail.mockReset();
        mockDomToJpeg.mockReset();

        global.fetch = vi.fn(() =>
            Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ id: 101 }),
            })
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
        global.fetch = originalFetch;
        global.Image = originalImage;
        window.location.href = originalHref;
        simulationArea.context = originalSimContext;
        backgroundArea.context = originalBgContext;
        verilogModeSet(false);
    });

    describe('generateImage', () => {
        test('returns PNG data URL without downloading when down is false', () => {
            const expectedDataUrl = 'data:image/png;base64,PNGDATA';
            const toDataURLSpy = vi
                .spyOn(simulationArea.canvas, 'toDataURL')
                .mockReturnValue(expectedDataUrl);
            interceptAnchorCreation();

            const result = generateImage('png', 'current', false, 1, false);

            expect(result).toBe(expectedDataUrl);
            expect(toDataURLSpy).toHaveBeenCalledWith('image/png');
            expect(createdAnchors).toHaveLength(0);
        });

        test('forces opaque background for JPEG even when transparent is true', () => {
            const expectedDataUrl = 'data:image/jpeg;base64,JPEGDATA';
            const originalContext = simulationArea.context;
            const spyCtx = createSpyContext();
            const fillStyles = [];
            spyCtx.fill.mockImplementation(() => {
                fillStyles.push(spyCtx.fillStyle);
            });
            simulationArea.context = spyCtx;
            const toDataURLSpy = vi
                .spyOn(simulationArea.canvas, 'toDataURL')
                .mockReturnValue(expectedDataUrl);

            global.width = 640;
            global.height = 480;
            globalScope.scale = 1;

            try {
                const result = generateImage('jpeg', 'current', true, 1, false);

                expect(result).toBe(expectedDataUrl);
                expect(toDataURLSpy).toHaveBeenCalledWith('image/jpeg');
                expect(spyCtx.rect).toHaveBeenCalledWith(0, 0, 640, 480);
                expect(fillStyles[0]).toBe(colors['canvas_fill']);
            } finally {
                simulationArea.context = originalContext;
            }
        });

        test('skips background fill for transparent PNG', () => {
            const originalContext = simulationArea.context;
            const spyCtx = createSpyContext();
            simulationArea.context = spyCtx;
            vi.spyOn(simulationArea.canvas, 'toDataURL').mockReturnValue(
                'data:image/png;base64,TRANSPARENT'
            );

            global.width = 500;
            global.height = 300;
            globalScope.scale = 1;

            try {
                generateImage('png', 'current', true, 1, false);

                expect(spyCtx.rect).not.toHaveBeenCalledWith(0, 0, 500, 300);
            } finally {
                simulationArea.context = originalContext;
            }
        });

        test('downloads raster image with matching filename and data URL via downloadAsImg', () => {
            const expectedDataUrl = 'data:image/png;base64,DOWNLOADPNG';
            vi.spyOn(simulationArea.canvas, 'toDataURL').mockReturnValue(
                expectedDataUrl
            );
            interceptAnchorCreation();

            const result = generateImage('png', 'current', false, 1, true);

            expect(result).toBeUndefined();
            expect(createdAnchors).toHaveLength(1);
            expect(createdAnchors[0].download).toBe(`${globalScope.name}.png`);
            expect(createdAnchors[0].href).toBe(expectedDataUrl);
            expect(createdAnchors[0].click).toHaveBeenCalledTimes(1);
        });

        test('downloads JPEG image with .jpeg extension', () => {
            const expectedDataUrl = 'data:image/jpeg;base64,DOWNLOADJPEG';
            const toDataURLSpy = vi
                .spyOn(simulationArea.canvas, 'toDataURL')
                .mockReturnValue(expectedDataUrl);
            interceptAnchorCreation();

            generateImage('jpeg', 'current', false, 1, true);

            expect(toDataURLSpy).toHaveBeenCalledWith('image/jpeg');
            expect(createdAnchors).toHaveLength(1);
            expect(createdAnchors[0].download).toBe(`${globalScope.name}.jpeg`);
            expect(createdAnchors[0].href).toBe(expectedDataUrl);
            expect(createdAnchors[0].click).toHaveBeenCalledTimes(1);
        });

        test('uses circuit bounding box plus padding when view is full', () => {
            const originalContext = simulationArea.context;
            const spyCtx = createSpyContext();
            simulationArea.context = spyCtx;
            let serializedSize;
            vi.spyOn(simulationArea.canvas, 'toDataURL').mockImplementation(() => {
                serializedSize = {
                    width: simulationArea.canvas.width,
                    height: simulationArea.canvas.height,
                };
                return 'data:image/png;base64,FULL';
            });

            findDimensions();
            const resolution = 2;
            const expectedWidth =
                (simulationArea.maxWidth - simulationArea.minWidth + 100) *
                resolution;
            const expectedHeight =
                (simulationArea.maxHeight - simulationArea.minHeight + 100) *
                resolution;

            try {
                generateImage('png', 'full', false, resolution, false);

                expect(spyCtx.rect).toHaveBeenCalledWith(
                    0,
                    0,
                    expectedWidth,
                    expectedHeight
                );
                expect(serializedSize).toEqual({
                    width: expectedWidth,
                    height: expectedHeight,
                });
            } finally {
                simulationArea.context = originalContext;
            }
        });

        test('scales current-view dimensions by resolution divided by current scale', () => {
            const originalContext = simulationArea.context;
            const spyCtx = createSpyContext();
            simulationArea.context = spyCtx;
            let serializedSize;
            vi.spyOn(simulationArea.canvas, 'toDataURL').mockImplementation(() => {
                serializedSize = {
                    width: simulationArea.canvas.width,
                    height: simulationArea.canvas.height,
                };
                return 'data:image/png;base64,SCALED';
            });

            global.width = 800;
            global.height = 600;
            globalScope.scale = 2;

            try {
                generateImage('png', 'current', false, 3, false);

                expect(spyCtx.rect).toHaveBeenCalledWith(0, 0, 1200, 900);
                expect(serializedSize).toEqual({
                    width: 1200,
                    height: 900,
                });
            } finally {
                simulationArea.context = originalContext;
            }
        });

        test('generates and downloads serialized SVG via download helper', () => {
            interceptAnchorCreation();
            global.width = 600;
            global.height = 400;
            globalScope.scale = 1;

            generateImage('svg', 'current', false, 1, true);

            expect(createdAnchors).toHaveLength(1);
            const anchor = createdAnchors[0];
            expect(anchor.getAttribute('download')).toBe(`${globalScope.name}.svg`);
            const href = anchor.getAttribute('href');
            expect(href.startsWith('data:text/plain;charset=utf-8,')).toBe(true);
            const decodedSvg = decodeURIComponent(
                href.replace('data:text/plain;charset=utf-8,', '')
            );
            expect(decodedSvg).toContain('<svg');
            expect(decodedSvg).toContain('</svg>');
            expect(anchor.dispatchEvent).toHaveBeenCalledTimes(1);
            expect(anchor.dispatchEvent.mock.calls[0][0].type).toBe('click');
        });

        test('restores viewport, canvas dimensions, and rendering contexts after raster generation', () => {
            const originalSimCtx = createSpyContext();
            const originalBgCtx = createSpyContext();
            simulationArea.context = originalSimCtx;
            backgroundArea.context = originalBgCtx;
            const getCtxSpy = vi
                .spyOn(HTMLCanvasElement.prototype, 'getContext')
                .mockImplementation(function () {
                    return this.id === 'backgroundArea'
                        ? originalBgCtx
                        : originalSimCtx;
                });

            vi.spyOn(simulationArea.canvas, 'toDataURL').mockReturnValue(
                'data:image/png;base64,RESTORE'
            );

            globalScope.ox = 125;
            globalScope.oy = -75;
            globalScope.scale = 2;
            global.width = 640;
            global.height = 480;
            simulationArea.canvas.width = 640;
            simulationArea.canvas.height = 480;
            backgroundArea.canvas.width = 640;
            backgroundArea.canvas.height = 480;

            generateImage('png', 'full', false, 3, false);

            // Note: generateImage restores canvas dimensions and then calls
            // resetup(), which in jsdom recalculates global width/height from
            // clientWidth/clientHeight (0) and sets backgroundArea.canvas
            // dimensions to width/height + 100 * DPR. These assertions verify
            // the final post-resetup() sizing rather than intermediate writes.
            const fullWidth =
                (simulationArea.maxWidth - simulationArea.minWidth + 100) * 3;
            expect(globalScope.ox).toBe(125);
            expect(globalScope.oy).toBe(-75);
            expect(globalScope.scale).toBe(2);
            expect(simulationArea.canvas.width).toBe(global.width);
            expect(simulationArea.canvas.height).toBe(global.height);
            expect(simulationArea.canvas.width).not.toBe(fullWidth);
            expect(backgroundArea.canvas.width).toBe(
                global.width + 100 * global.DPR
            );
            expect(backgroundArea.canvas.height).toBe(
                global.height + 100 * global.DPR
            );
            expect(getCtxSpy).toHaveBeenCalledWith('2d');
            expect(simulationArea.context).toBe(originalSimCtx);
            expect(backgroundArea.context).toBe(originalBgCtx);
            expect(simulationArea.context).not.toBe(backgroundArea.context);
        });

        test('restores viewport, canvas dimensions, and original 2D contexts after SVG generation', () => {
            const originalSimCtx = createSpyContext();
            const originalBgCtx = createSpyContext();
            simulationArea.context = originalSimCtx;
            backgroundArea.context = originalBgCtx;
            vi.spyOn(
                HTMLCanvasElement.prototype,
                'getContext'
            ).mockImplementation(function () {
                return this.id === 'backgroundArea'
                    ? originalBgCtx
                    : originalSimCtx;
            });
            interceptAnchorCreation();

            globalScope.ox = -40;
            globalScope.oy = 90;
            globalScope.scale = 1.5;
            global.width = 720;
            global.height = 540;
            simulationArea.canvas.width = 720;
            simulationArea.canvas.height = 540;
            backgroundArea.canvas.width = 720;
            backgroundArea.canvas.height = 540;

            generateImage('svg', 'current', true, 2, true);

            // Final post-resetup() sizing (see note in raster restoration test above).
            expect(globalScope.ox).toBe(-40);
            expect(globalScope.oy).toBe(90);
            expect(globalScope.scale).toBe(1.5);
            expect(simulationArea.canvas.width).toBe(global.width);
            expect(simulationArea.canvas.height).toBe(global.height);
            expect(backgroundArea.canvas.width).toBe(
                global.width + 100 * global.DPR
            );
            expect(backgroundArea.canvas.height).toBe(
                global.height + 100 * global.DPR
            );
            expect(simulationArea.context).toBe(originalSimCtx);
            expect(backgroundArea.context).toBe(originalBgCtx);
            expect(simulationArea.context.getSerializedSvg).toBeUndefined();
        });
    });

    describe('save online flow (non-overlapping with #1544/#1545/#1546/#1548)', () => {
        test('aborts without network request when project name prompt is canceled', async () => {
            setProjectName('');
            mockProvideProjectName.mockResolvedValue(new Error('cancel'));

            await save();

            expect(mockProvideProjectName).toHaveBeenCalledTimes(1);
            expect(global.fetch).not.toHaveBeenCalled();
            expect(document.querySelector('.loadingIcon')?.style.opacity).toBe(
                '0'
            );
        });

        test('unauthenticated user stores recover_login and redirects when confirmed', async () => {
            window.isUserLoggedIn = false;
            mockConfirmOption.mockResolvedValue(true);

            await save();

            const savedRecovery = localStorage.getItem('recover_login');
            expect(savedRecovery).not.toBeNull();
            const parsed = JSON.parse(savedRecovery);
            expect(parsed.name).toBe(getProjectName());
            expect(Array.isArray(parsed.scopes)).toBe(true);
            expect(mockConfirmOption).toHaveBeenCalledWith(
                'You have to login to save the project, you will be redirected to the login page.'
            );
            expect(window.location.href).toBe('/users/sign_in');
            expect(global.fetch).not.toHaveBeenCalled();
        });

        test('unauthenticated user stores recover_login and hides loading icon when declined', async () => {
            window.isUserLoggedIn = false;
            mockConfirmOption.mockResolvedValue(false);

            await save();

            expect(localStorage.getItem('recover_login')).not.toBeNull();
            expect(window.location.href).toBe(originalHref);
            expect(document.querySelector('.loadingIcon')?.style.opacity).toBe(
                '0'
            );
            expect(global.fetch).not.toHaveBeenCalled();
        });

        test.each([0, undefined, null, '', '0'])(
            'sends POST /api/v1/projects with auth and CSRF headers when logixProjectId is %p',
            async (newProjectId) => {
                window.logixProjectId = newProjectId;
                const meta = document.createElement('meta');
                meta.setAttribute('name', 'csrf-token');
                meta.setAttribute('content', 'csrf-abc-123');
                document.head.appendChild(meta);
                document.cookie = 'cvt=auth-token-xyz';
                localStorage.setItem('recover', '{"stale":true}');

                try {
                    await save();

                    expect(global.fetch).toHaveBeenCalledTimes(1);
                    const [url, options] = global.fetch.mock.calls[0];
                    expect(url).toBe('/api/v1/projects');
                    expect(options.method).toBe('POST');
                    expect(options.headers).toEqual({
                        'Content-Type': 'application/json',
                        'X-CSRF-Token': 'csrf-abc-123',
                        Authorization: 'Token auth-token-xyz',
                    });

                    const payload = JSON.parse(options.body);
                    expect(payload.name).toBe('Test Circuit');
                    expect(typeof payload.data).toBe('string');
                    expect(JSON.parse(payload.data).name).toBe('Test Circuit');
                    expect(typeof payload.image).toBe('string');
                    await vi.waitFor(() => {
                        expect(localStorage.getItem('recover')).toBeNull();
                    });
                } finally {
                    meta.remove();
                }
            }
        );

        test('sends PATCH /api/v1/projects/update_circuit with project id for existing projects', async () => {
            window.logixProjectId = 98765;
            const meta = document.createElement('meta');
            meta.setAttribute('name', 'csrf-token');
            meta.setAttribute('content', 'csrf-patch-456');
            document.head.appendChild(meta);
            document.cookie = 'cvt=patch-token-789';

            try {
                await save();

                expect(global.fetch).toHaveBeenCalledTimes(1);
                const [url, options] = global.fetch.mock.calls[0];
                expect(url).toBe('/api/v1/projects/update_circuit');
                expect(options.method).toBe('PATCH');
                expect(options.headers).toEqual({
                    'Content-Type': 'application/json',
                    'X-CSRF-Token': 'csrf-patch-456',
                    Authorization: 'Token patch-token-789',
                });

                const payload = JSON.parse(options.body);
                expect(payload.id).toBe(98765);
                expect(payload.name).toBe('Test Circuit');
                expect(JSON.parse(payload.data).name).toBe('Test Circuit');
                expect(typeof payload.image).toBe('string');
            } finally {
                meta.remove();
            }
        });

        test('in verilog mode captures CodeMirror via domtoimage, crops to 500x313, and restores dimensions', async () => {
            verilogModeSet(true);
            window.logixProjectId = undefined;

            const existingCodeMirror =
                document.getElementsByClassName('CodeMirror')[0];
            const codeMirrorEl =
                existingCodeMirror || document.createElement('div');
            if (!existingCodeMirror) {
                codeMirrorEl.className = 'CodeMirror';
                document.body.appendChild(codeMirrorEl);
            }
            const prevInlineWidth = codeMirrorEl.style.width;
            const prevInlineHeight = codeMirrorEl.style.height;
            codeMirrorEl.style.width = '800px';
            codeMirrorEl.style.height = '600px';

            const rawJpeg = 'data:image/jpeg;base64,RAWCODE';
            const croppedJpeg = 'data:image/jpeg;base64,CROPPEDCODE';
            mockDomToJpeg.mockResolvedValue(rawJpeg);

            const cropCtx = createSpyContext();
            const originalCreateElement = document.createElement.bind(document);
            let cropCanvas;
            vi.spyOn(document, 'createElement').mockImplementation(
                (tagName, ...rest) => {
                    const el = originalCreateElement(tagName, ...rest);
                    if (
                        typeof tagName === 'string' &&
                        tagName.toUpperCase() === 'CANVAS'
                    ) {
                        cropCanvas = el;
                        el.getContext = vi.fn(() => cropCtx);
                        el.toDataURL = vi.fn(() => croppedJpeg);
                    }
                    return el;
                }
            );

            global.Image = class MockImage {
                constructor() {
                    this._src = '';
                    this.onload = null;
                }
                get src() {
                    return this._src;
                }
                set src(value) {
                    this._src = value;
                    queueMicrotask(() => {
                        if (this.onload) this.onload();
                    });
                }
            };

            try {
                await save();

                expect(mockDomToJpeg).toHaveBeenCalledWith(codeMirrorEl);
                expect(cropCanvas.width).toBe(500);
                expect(cropCanvas.height).toBe(313);
                const [drawnImg] = cropCtx.drawImage.mock.calls[0];
                expect(drawnImg).toBeInstanceOf(global.Image);
                expect(drawnImg.src).toBe(rawJpeg);
                expect(cropCtx.drawImage).toHaveBeenCalledWith(
                    drawnImg,
                    0,
                    0,
                    500,
                    313,
                    0,
                    0,
                    500,
                    313
                );
                expect(codeMirrorEl.style.width).toBe('800px');
                expect(codeMirrorEl.style.height).toBe('600px');

                const [, options] = global.fetch.mock.calls[0];
                const payload = JSON.parse(options.body);
                expect(payload.image).toBe(croppedJpeg);
            } finally {
                if (!existingCodeMirror) {
                    codeMirrorEl.remove();
                } else {
                    codeMirrorEl.style.width = prevInlineWidth;
                    codeMirrorEl.style.height = prevInlineHeight;
                }
            }
        });
    });
});
