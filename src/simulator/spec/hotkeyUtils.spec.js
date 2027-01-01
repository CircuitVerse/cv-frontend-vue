import { objectSize, getKey, getOS, checkRestricted } from '../src/hotkey_binder/model/utils';

function mockBrowser(platform, userAgent = '') {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
}

afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
});

describe('objectSize', () => {
    test('returns 0 for an empty object', () => {
        expect(objectSize({})).toBe(0);
    });
    test('counts the keys', () => {
        expect(objectSize({ a: 1, b: 2, c: 3 })).toBe(3);
    });
});

describe('getKey', () => {
    test('finds a key by primitive value', () => {
        expect(getKey({ a: 1, b: 2 }, 2)).toBe('b');
    });
    test('finds a key by object value', () => {
        expect(getKey({ a: { x: 1 }, b: { x: 2 } }, { x: 2 })).toBe('b');
    });
    test('returns undefined when nothing matches', () => {
        expect(getKey({ a: 1 }, 99)).toBeUndefined();
    });
});

describe('getOS', () => {
    test('detects Windows', () => {
        mockBrowser('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
        expect(getOS()).toBe('Windows');
    });
    test('detects MacOS', () => {
        mockBrowser('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
        expect(getOS()).toBe('MacOS');
    });
    test('detects Linux', () => {
        mockBrowser('Linux x86_64', 'Mozilla/5.0 (X11; Linux x86_64)');
        expect(getOS()).toBe('Linux');
    });
    test('returns an empty string for an unknown system', () => {
        mockBrowser('Foo', 'Bar');
        expect(getOS()).toBe('');
    });
});

describe('checkRestricted', () => {
    test('restricts Ctrl + N on Windows', () => {
        mockBrowser('Win32', 'Windows NT 10.0');
        expect(checkRestricted('Ctrl + N')).toBe(true);
    });
    test('allows a combination that is not restricted', () => {
        mockBrowser('Win32', 'Windows NT 10.0');
        expect(checkRestricted('Ctrl + Z')).toBe(false);
    });
    test('uses Meta instead of Ctrl on MacOS', () => {
        mockBrowser('MacIntel', 'Macintosh');
        expect(checkRestricted('Meta + N')).toBe(true);
        expect(checkRestricted('Ctrl + N')).toBe(false);
    });
});

describe('Storage helpers', () => {
    test('set then get returns the same object', () => {
        localStorage.set('k', { a: 1 });
        expect(localStorage.get('k')).toEqual({ a: 1 });
    });
    test('get returns null for a missing key', () => {
        expect(localStorage.get('missing')).toBeNull();
    });
    test('get returns null and logs for invalid JSON', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
        localStorage.setItem('bad', '{oops');
        expect(localStorage.get('bad')).toBeNull();
        expect(spy).toHaveBeenCalled();
    });
});