// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Platform {
			env: Env;
			ctx: ExecutionContext;
			caches: CacheStorage;
			cf?: IncomingRequestCfProperties;
		}

		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	interface Window {
		turnstile?: {
			render: (
				element: HTMLElement,
				options: {
					sitekey: string;
					action?: string;
					theme?: 'light' | 'dark' | 'auto';
					size?: 'normal' | 'compact' | 'flexible';
					appearance?: 'always' | 'execute' | 'interaction-only';
					execution?: 'render' | 'execute';
					callback?: (token: string) => void;
					'error-callback'?: () => void;
					'expired-callback'?: () => void;
					'timeout-callback'?: () => void;
					'before-interactive-callback'?: () => void;
					'after-interactive-callback'?: () => void;
				}
			) => string | undefined;
			execute: (widgetId?: string) => void;
			reset: (widgetId?: string) => void;
			remove: (widgetId: string) => void;
		};
	}
}

export {};
