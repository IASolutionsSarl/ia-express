import { createPinia, setActivePinia } from 'pinia';
import { shallowRef } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVariablesStore } from './variables';

// The isolated canvas creates its router when `_front/main.js` loads (`wwLib.editor.router`),
// but `wwLib.front.router` is only set by `initFront`, after the canvas draft is hydrated.
describe('query variables in the isolated canvas', () => {
    let currentRoute;
    let runtime;
    let variables;

    beforeEach(() => {
        setActivePinia(createPinia());
        currentRoute = shallowRef({ path: '/', meta: {} });
        runtime = {
            editor: { isolatedCanvas: true, router: { currentRoute } },
            front: {},
            store: { data: { pageParameterVariables: {} } },
            getFrontRouter() {
                return this.front.router;
            },
            getEditorRouter() {
                return this.editor.router;
            },
        };
        vi.stubGlobal('wwLib', runtime);
        variables = useVariablesStore();
        variables.add('website', 'query-id', { id: 'query-id', name: 'code', type: 'query' });
        variables.values['query-id'] = 'stored';
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('returns the stored value when read before initFront sets the front router', () => {
        expect(variables.customCodeVariables['query-id']).toBe('stored');
        expect(variables.customCodeVariables.code).toBe('stored');
    });

    it('still returns the OAuth response once the first navigation brings it', () => {
        expect(variables.customCodeVariables['query-id']).toBe('stored');

        currentRoute.value = { path: '/', meta: { previewOAuth: { code: 'oauth-code' } } };
        runtime.front.router = runtime.editor.router;

        expect(variables.customCodeVariables['query-id']).toBe('oauth-code');
    });

    it('falls back to the stored value when the route has no OAuth response for it', () => {
        runtime.front.router = runtime.editor.router;
        currentRoute.value = { path: '/', meta: { previewOAuth: { state: 'pending' } } };

        expect(variables.customCodeVariables['query-id']).toBe('stored');
    });
});
