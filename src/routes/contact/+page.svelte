<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { deserialize } from '$app/forms';
	import { cubicIn, quintOut } from 'svelte/easing';
	import { ArrowLeft, ArrowRight, X } from '@lucide/svelte';
	import { Spark } from 'loadsv';
	import gsap from 'gsap';

	import SEO from '$lib/components/seo.svelte';

	const EMAIL = 'hello@pedrolunet.dev';
	const TURNSTILE_SITEKEY = '0x4AAAAAAGpD_DwHeEnBNvCG';
	const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
	const DIALOG_DURATION = 500;

	const STEPS = [
		{ prompt: "What's your\nname?", action: 'Continue' },
		{ prompt: "What's on\nyour mind?", action: 'Continue' },
		{ prompt: 'Where should\nI reply?', action: 'Send message' }
	] as const;

	type Step = 0 | 1 | 2;
	type Status = 'idle' | 'sending' | 'sent';

	let flowOpen = $state(false);
	let ctaEl = $state<HTMLButtonElement>();
	let dialogEl = $state<HTMLDivElement>();

	let step = $state<Step>(0);
	let status = $state<Status>('idle');

	let name = $state('');
	let message = $state('');
	let email = $state('');
	let error = $state('');

	let nameInput = $state<HTMLInputElement>();
	let messageInput = $state<HTMLTextAreaElement>();
	let emailInput = $state<HTMLInputElement>();
	let successEl = $state<HTMLHeadingElement>();
	let questionEl = $state<HTMLHeadingElement>();
	let fieldEl = $state<HTMLDivElement>();

	let morphing = false;
	let stepDirection: 1 | -1 = 1;

	let openTimer: ReturnType<typeof setTimeout> | undefined;
	let closeTimer: ReturnType<typeof setTimeout> | undefined;

	// Turnstile
	let turnstileToken = $state('');
	let widgetId: string | undefined;
	let challengeVisible = $state(false);
	let turnstileLoader: Promise<void> | null = null;
	let widgetReady: Promise<void> | null = null;
	let widgetResolve: (() => void) | null = null;
	let widgetReject: ((error: Error) => void) | null = null;
	let widgetFailed = false;
	let verificationResolve: ((token: string) => void) | null = null;
	let verificationReject: ((error: Error) => void) | null = null;
	let verificationTimer: ReturnType<typeof setTimeout> | undefined;

	const live = $derived(
		status === 'sent'
			? 'Message sent.'
			: status === 'sending'
				? 'Sending message.'
				: STEPS[step].prompt.replace('\n', ' ')
	);

	function errorFor(index: Step) {
		if (index === 0) return name.trim() ? '' : 'Add your name.';
		if (index === 1) return message.trim() ? '' : 'Write something first.';
		if (!email.trim()) return 'Add your email.';
		return EMAIL_PATTERN.test(email.trim()) ? '' : 'That email looks wrong.';
	}

	function validate(index: Step) {
		error = errorFor(index);
		return error === '';
	}

	function validateAll() {
		const invalid: Step | null = !name.trim()
			? 0
			: !message.trim()
				? 1
				: !EMAIL_PATTERN.test(email.trim())
					? 2
					: null;

		if (invalid !== null) {
			step = invalid;
			error = errorFor(invalid);
			void focusStep(invalid);
			return false;
		}

		return true;
	}

	async function focusStep(index: Step) {
		await tick();
		const field = index === 0 ? nameInput : index === 1 ? messageInput : emailInput;
		field?.focus();

		if (field instanceof HTMLTextAreaElement) {
			field.setSelectionRange(field.value.length, field.value.length);
		} else if (field instanceof HTMLInputElement && field.type === 'text') {
			field.setSelectionRange(field.value.length, field.value.length);
		}
	}

	function prefersReducedMotion() {
		return (
			typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
		);
	}

	// Each word lives in an overflow-hidden mask, so it can roll in and out
	// without changing the type's footprint.
	function kinetic(node: HTMLElement) {
		const words = node.querySelectorAll<HTMLElement>('[data-word]');
		if (words.length === 0) return;

		if (prefersReducedMotion()) {
			gsap.fromTo(words, { opacity: 0 }, { opacity: 1, duration: 0.2, stagger: 0.01 });
			return;
		}

		const tween = gsap.fromTo(
			words,
			{ yPercent: stepDirection * 110 },
			{
				yPercent: 0,
				duration: 0.7,
				stagger: 0.045,
				ease: 'power4.out',
				overwrite: true
			}
		);

		return {
			destroy() {
				tween.kill();
			}
		};
	}

	function fieldIn(node: HTMLElement) {
		const line = node.querySelector<HTMLElement>('.field-line');

		if (prefersReducedMotion()) {
			gsap.fromTo(node, { opacity: 0 }, { opacity: 1, duration: 0.2 });
			return;
		}

		const tl = gsap.timeline();
		tl.fromTo(
			node,
			{ opacity: 0, y: 10 },
			{ opacity: 1, y: 0, duration: 0.35, delay: 0.08, ease: 'power3.out' }
		);

		if (line) {
			tl.fromTo(line, { scaleX: 0 }, { scaleX: 1, duration: 0.5, ease: 'power3.out' }, 0.12);
		}

		return {
			destroy() {
				tl.kill();
			}
		};
	}

	function successIn(node: HTMLElement) {
		const rest = node.querySelectorAll<HTMLElement>('[data-success-rest]');

		if (prefersReducedMotion()) {
			gsap.fromTo(node, { opacity: 0 }, { opacity: 1, duration: 0.2 });
			return;
		}

		const title = node.querySelector<HTMLElement>('.question');
		const tl = gsap.timeline();

		if (title) {
			tl.fromTo(
				title,
				{ scale: 1.08, rotate: -1.2, opacity: 0, y: -6 },
				{ scale: 1, rotate: 0, opacity: 1, y: 0, duration: 0.6, ease: 'expo.out' }
			);
		}

		tl.fromTo(
			rest,
			{ opacity: 0, y: 8 },
			{ opacity: 1, y: 0, duration: 0.4, stagger: 0.08, ease: 'power3.out' },
			0.25
		);

		return {
			destroy() {
				tl.kill();
			}
		};
	}

	function magnetic(node: HTMLButtonElement) {
		if (
			!window.matchMedia('(hover: hover) and (pointer: fine)').matches ||
			prefersReducedMotion()
		) {
			return;
		}

		const content = node.querySelector<HTMLElement>('[data-magnetic]');
		if (!content) return;

		const xTo = gsap.quickTo(content, 'x', { duration: 0.35, ease: 'power3.out' });
		const yTo = gsap.quickTo(content, 'y', { duration: 0.35, ease: 'power3.out' });

		const move = (event: PointerEvent) => {
			const rect = node.getBoundingClientRect();
			xTo(gsap.utils.clamp(-4, 4, (event.clientX - (rect.left + rect.width / 2)) * 0.05));
			yTo(gsap.utils.clamp(-3, 3, (event.clientY - (rect.top + rect.height / 2)) * 0.12));
		};

		const leave = () => {
			xTo(0);
			yTo(0);
		};

		node.addEventListener('pointermove', move);
		node.addEventListener('pointerleave', leave);

		return {
			destroy() {
				node.removeEventListener('pointermove', move);
				node.removeEventListener('pointerleave', leave);
				gsap.killTweensOf(content);
			}
		};
	}

	function loadTurnstile() {
		if (typeof window === 'undefined' || window.turnstile) return Promise.resolve();
		if (turnstileLoader) return turnstileLoader;

		turnstileLoader = new Promise<void>((resolve, reject) => {
			let timer: ReturnType<typeof setTimeout>;
			const finish = () => {
				clearTimeout(timer);
				resolve();
			};
			const fail = () => {
				clearTimeout(timer);
				reject(new Error('verification unavailable'));
			};
			const existing = document.querySelector<HTMLScriptElement>(
				'script[src^="https://challenges.cloudflare.com/turnstile"]'
			);

			timer = setTimeout(fail, 10_000);

			if (existing) {
				existing.addEventListener('load', finish, { once: true });
				existing.addEventListener('error', fail, { once: true });
				return;
			}

			const script = document.createElement('script');
			script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
			script.async = true;
			script.defer = true;
			script.addEventListener('load', finish, { once: true });
			script.addEventListener('error', fail, { once: true });
			document.head.appendChild(script);
		}).catch((error) => {
			turnstileLoader = null;
			throw error;
		});

		return turnstileLoader;
	}

	function widgetReadyPromise() {
		if (widgetId !== undefined) return Promise.resolve();
		if (widgetFailed) return Promise.reject(new Error('verification unavailable'));

		if (!widgetReady) {
			widgetReady = new Promise<void>((resolve, reject) => {
				widgetResolve = resolve;
				widgetReject = reject;
			});
		}

		return widgetReady;
	}

	function clearWidgetReady() {
		widgetReady = null;
		widgetResolve = null;
		widgetReject = null;
	}

	// The widget mounts inside the checking step, so the verification surface is
	// part of the flow rather than a floating badge.
	function turnstileWidget(node: HTMLDivElement) {
		let disposed = false;
		let cleanup: (() => void) | undefined;
		widgetFailed = false;

		void loadTurnstile()
			.then(() => {
				if (disposed || !node.isConnected || !window.turnstile) {
					throw new Error('verification unavailable');
				}

				const id = window.turnstile.render(node, {
					sitekey: TURNSTILE_SITEKEY,
					action: 'contact',
					theme: document.documentElement.classList.contains('light') ? 'light' : 'dark',
					size: 'flexible',
					execution: 'execute',
					appearance: 'interaction-only',
					callback: onTurnstileToken,
					'error-callback': failVerification,
					'expired-callback': () => {
						challengeVisible = false;
						turnstileToken = '';
					},
					'before-interactive-callback': () => {
						challengeVisible = true;
					},
					'after-interactive-callback': () => {
						challengeVisible = true;
					}
				});

				if (id === undefined) throw new Error('verification unavailable');

				widgetId = id;
				widgetResolve?.();
				clearWidgetReady();

				cleanup = () => {
					window.turnstile?.remove(id);
					if (widgetId === id) widgetId = undefined;
					turnstileToken = '';
				};
			})
			.catch(() => {
				widgetFailed = true;
				widgetReject?.(new Error('verification unavailable'));
				clearWidgetReady();
			});

		return {
			destroy() {
				disposed = true;
				cleanup?.();
			}
		};
	}

	function animateOut(
		question: HTMLElement | undefined,
		field: HTMLElement | undefined,
		direction: 1 | -1
	) {
		if (prefersReducedMotion() || !question || !field) return Promise.resolve();

		return new Promise<void>((resolve) => {
			gsap
				.timeline({ onComplete: resolve })
				.to(
					question.querySelectorAll('[data-word]'),
					{
						yPercent: -110 * direction,
						duration: 0.28,
						stagger: 0.02,
						ease: 'power2.in',
						overwrite: true
					},
					0
				)
				.to(
					field,
					{
						opacity: 0,
						y: -8 * direction,
						duration: 0.22,
						ease: 'power2.in',
						overwrite: true
					},
					0
				);
		});
	}

	async function stepTo(next: Step, direction: 1 | -1) {
		if (morphing) return;
		morphing = true;
		stepDirection = direction;

		await animateOut(questionEl, fieldEl, direction);

		step = next;
		error = '';
		await tick();
		void focusStep(next);
		morphing = false;
	}

	function advance() {
		if (status !== 'idle' || morphing) return;

		if (step === 2) {
			void send();
			return;
		}

		if (!validate(step)) return;

		const next = (step + 1) as Step;
		void stepTo(next, 1);
	}

	function goBack() {
		if (status !== 'idle' || step === 0 || morphing) return;

		const previous = (step - 1) as Step;
		void stepTo(previous, -1);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key !== 'Enter' || event.isComposing) return;

		// The message is multi-line: plain Enter adds a line, the modifier combo
		// moves on. The single-line fields advance on Enter.
		if (step === 1 && !event.metaKey && !event.ctrlKey) return;

		event.preventDefault();
		advance();
	}

	async function send() {
		if (status !== 'idle' || morphing || !validateAll()) return;

		status = 'sending';
		error = '';
		await tick();

		const started = performance.now();

		let token: string;
		try {
			token = await ensureToken();
		} catch {
			status = 'idle';
			error = "The check didn't finish. Try again.";
			resetVerification();
			void focusStep(2);
			return;
		}

		// Keep the button state long enough to read.
		const remaining = 500 - (performance.now() - started);
		if (remaining > 0) {
			await new Promise((resolve) => setTimeout(resolve, remaining));
		}

		try {
			const body = new FormData();
			body.set('name', name.trim());
			body.set('email', email.trim());
			body.set('message', message.trim());
			body.set('cf-turnstile-response', token);

			const response = await fetch(location.pathname, {
				method: 'POST',
				headers: { 'x-sveltekit-action': 'true' },
				body
			});
			const result = deserialize(await response.text());

			if (result.type === 'success') {
				await animateOut(questionEl, fieldEl, 1);

				status = 'sent';
				await tick();
				successEl?.focus();
				return;
			}

			const failure =
				result.type === 'failure' ? (result.data as { error?: string } | undefined) : null;
			error = failure?.error ?? "That didn't send. Try again.";
		} catch {
			error = "That didn't send. Try again.";
		} finally {
			if (status !== 'sent') {
				status = 'idle';
				void focusStep(2);
			}
			resetVerification();
		}
	}

	function resetFlow() {
		name = '';
		message = '';
		email = '';
		error = '';
		status = 'idle';
		step = 0;
		stepDirection = 1;
		resetVerification();
	}

	function openFlow() {
		resetFlow();
		flowOpen = true;

		clearTimeout(openTimer);
		openTimer = setTimeout(
			() => {
				if (flowOpen) void focusStep(0);
			},
			prefersReducedMotion() ? 50 : DIALOG_DURATION - 40
		);
	}

	function closeFlow() {
		flowOpen = false;
		clearTimeout(openTimer);

		failVerification();
		widgetReject?.(new Error('verification unavailable'));
		clearWidgetReady();
		turnstileToken = '';

		clearTimeout(closeTimer);
		closeTimer = setTimeout(
			() => {
				if (!flowOpen) ctaEl?.focus();
			},
			prefersReducedMotion() ? 0 : 260
		);
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (flowOpen && event.key === 'Escape') {
			event.preventDefault();
			closeFlow();
		}
	}

	function handleDialogKeydown(event: KeyboardEvent) {
		if (event.key !== 'Tab' || !dialogEl) return;

		const focusable = dialogEl.querySelectorAll<HTMLElement>(
			'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
		);
		if (focusable.length === 0) return;

		const first = focusable[0];
		const last = focusable[focusable.length - 1];

		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}

	function onTurnstileToken(token: string) {
		challengeVisible = false;
		turnstileToken = token;
		clearTimeout(verificationTimer);
		verificationResolve?.(token);
		verificationResolve = null;
		verificationReject = null;
	}

	function failVerification() {
		challengeVisible = false;
		clearTimeout(verificationTimer);
		verificationReject?.(new Error('verification failed'));
		verificationResolve = null;
		verificationReject = null;
	}

	async function ensureToken(): Promise<string> {
		if (turnstileToken) return turnstileToken;

		let renderTimer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([
				widgetReadyPromise(),
				new Promise<never>((_, reject) => {
					renderTimer = setTimeout(() => reject(new Error('verification unavailable')), 10_000);
				})
			]);
		} finally {
			clearTimeout(renderTimer);
		}

		if (turnstileToken) return turnstileToken;
		if (widgetId === undefined || !window.turnstile) {
			throw new Error('verification unavailable');
		}

		return new Promise((resolve, reject) => {
			verificationResolve = resolve;
			verificationReject = reject;
			verificationTimer = setTimeout(failVerification, 90_000);
			window.turnstile?.execute(widgetId);
		});
	}

	function resetVerification() {
		clearTimeout(verificationTimer);
		verificationResolve = null;
		verificationReject = null;
		turnstileToken = '';
		challengeVisible = false;
		clearWidgetReady();
		if (widgetId !== undefined) window.turnstile?.reset(widgetId);
	}

	// A full-height sheet that rises from the bottom of the viewport. Keeping the
	// surface opaque (unlike a fade) stops the landing and the sheet from
	// overlapping while it moves.
	function sheet(
		_node: HTMLElement,
		{
			duration = DIALOG_DURATION,
			easing = quintOut
		}: { duration?: number; easing?: (t: number) => number } = {}
	) {
		return {
			duration: prefersReducedMotion() ? 0 : duration,
			easing,
			css: (t: number) => `transform: translateY(${(1 - t) * 100}%)`
		};
	}

	// Lock the page and the header while the message sheet is open.
	$effect(() => {
		if (!flowOpen) return;

		const previous = document.body.style.overflow;
		const header = document.querySelector('header');

		document.body.style.overflow = 'hidden';
		header?.setAttribute('inert', '');

		return () => {
			document.body.style.overflow = previous;
			header?.removeAttribute('inert');
		};
	});

	onMount(() => {
		void loadTurnstile().catch(() => {});

		return () => {
			clearTimeout(openTimer);
			clearTimeout(closeTimer);
			clearTimeout(verificationTimer);
			verificationResolve = null;
			verificationReject = null;
			clearWidgetReady();
			if (widgetId !== undefined) {
				window.turnstile?.remove(widgetId);
				widgetId = undefined;
			}
		};
	});
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<SEO
	title="Contact - Pedro Lunet"
	description="Get in touch with Pedro Lunet, a Design Engineer based in Porto, Portugal."
/>

{#snippet wordLines(lines: string[])}
	{#each lines as line (line)}
		{@const words = line.split(' ')}
		<span class="block">
			{#each words as word, i (i)}
				<span class="word-mask"><span class="word" data-word>{word}</span></span>{i <
				words.length - 1
					? ' '
					: ''}
			{/each}
		</span>
	{/each}
{/snippet}

<div class="landing flex flex-1 flex-col" class:flow-open={flowOpen} inert={flowOpen}>
	<div class="mx-auto flex w-full max-w-3xl flex-1 flex-col">
		<div class="flex flex-1 flex-col justify-center">
			<div class="flex flex-col items-center gap-10 text-center">
				<h1
					class="text-[clamp(3.5rem,14cqi,10rem)] leading-[0.8] font-bold tracking-tighter text-text uppercase 2xl:text-[clamp(4rem,8cqi,9rem)]"
					use:kinetic
				>
					{@render wordLines(["Let's", 'Talk.'])}
				</h1>

				<div class="landing-copy flex w-full flex-col items-center gap-6">
					<p class="max-w-sm text-base leading-relaxed font-light text-text-secondary">
						Have a project, a role, or a question? Write me a message.
					</p>

					<button
						bind:this={ctaEl}
						type="button"
						onclick={openFlow}
						use:magnetic
						class="group flex w-full max-w-sm cursor-pointer items-center justify-between border border-text/20 px-5 py-4 text-left transition-[background-color,border-color,color,transform] duration-200 ease-out hover:border-accent hover:bg-accent hover:text-accent-fg focus-visible:border-accent focus-visible:outline-none active:scale-[0.99]"
					>
						<span data-magnetic class="flex w-full items-center justify-between">
							<span class="text-xs font-bold tracking-widest uppercase">Write a message</span>
							<ArrowRight
								size={16}
								class="transition-transform duration-200 group-hover:translate-x-0.5"
							/>
						</span>
					</button>
				</div>
			</div>
		</div>

		<footer class="landing-footer flex flex-wrap items-center justify-center gap-x-8 gap-y-2 pt-4">
			<a
				href="mailto:{EMAIL}"
				class="text-xs font-light text-text-secondary transition-colors hover:text-accent"
			>
				{EMAIL}
			</a>

			<div class="flex gap-6">
				<a
					href="https://linkedin.com/in/PedroLunet"
					target="_blank"
					rel="noopener noreferrer"
					class="text-[10px] font-bold tracking-widest uppercase transition-colors hover:text-accent"
					>LinkedIn</a
				>
				<a
					href="https://github.com/PedroLunet"
					target="_blank"
					rel="noopener noreferrer"
					class="text-[10px] font-bold tracking-widest uppercase transition-colors hover:text-accent"
					>GitHub</a
				>
				<a
					href="https://x.com/jplunet"
					target="_blank"
					rel="noopener noreferrer"
					aria-label="X, @jplunet"
					class="text-[10px] font-bold tracking-widest uppercase transition-colors hover:text-accent"
					>X</a
				>
			</div>
		</footer>
	</div>
</div>

{#if flowOpen}
	<div
		bind:this={dialogEl}
		role="dialog"
		aria-modal="true"
		aria-labelledby="flow-label"
		tabindex="-1"
		class="fixed inset-0 z-70 flex flex-col bg-bg"
		data-lenis-prevent
		onkeydown={handleDialogKeydown}
		in:sheet={{ duration: DIALOG_DURATION, easing: quintOut }}
		out:sheet={{ duration: 240, easing: cubicIn }}
	>
		<div class="shrink-0 px-6 pt-4 pb-4 lg:px-9 lg:pt-8 2xl:px-24 2xl:pt-12">
			<div
				class="mx-auto flex w-full max-w-3xl items-center justify-between border-b border-text/10 pb-4"
			>
				<span
					id="flow-label"
					class="text-[10px] font-bold tracking-widest text-text-secondary uppercase"
				>
					{status === 'sent' ? 'Message sent' : 'New message'}
				</span>

				<button
					type="button"
					onclick={closeFlow}
					class="group flex cursor-pointer items-center gap-2 text-[10px] font-bold tracking-widest text-text-secondary uppercase transition-colors hover:text-text focus-visible:text-text"
				>
					Close
					<X size={14} class="transition-transform duration-200 group-hover:rotate-90" />
				</button>
			</div>
		</div>

		<div
			class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-12 lg:px-9 2xl:px-24"
			data-lenis-prevent
		>
			<div class="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center py-12 2xl:py-16">
				<div class="flow-panel relative flex min-h-[300px] w-full flex-col md:min-h-[400px]">
					<p class="sr-only" aria-live="polite">{live}</p>

					{#if status === 'sent'}
						<div use:successIn>
							<h2 class="question text-text outline-none" bind:this={successEl} tabindex="-1">
								{@render wordLines(['Sent.'])}
							</h2>

							<p
								class="mt-6 max-w-sm text-sm leading-relaxed font-light text-text-secondary"
								data-success-rest
							>
								I'll reply to <span class="text-text">{email.trim()}</span>.
							</p>

							<button
								type="button"
								onclick={closeFlow}
								class="mt-8 w-fit cursor-pointer text-xs font-light text-text-secondary transition-colors hover:text-accent focus-visible:text-accent"
								data-success-rest
							>
								Back to contact
							</button>
						</div>
					{:else}
						{#key step}
							<div>
								<h2
									id="flow-question"
									class="question text-text"
									bind:this={questionEl}
									use:kinetic
								>
									{@render wordLines(STEPS[step].prompt.split('\n'))}
								</h2>

								<div class="mt-6 w-full" bind:this={fieldEl} use:fieldIn>
									<div class="group relative h-24">
										{#if step === 0}
											<input
												id="contact-name"
												type="text"
												autocomplete="name"
												autocapitalize="words"
												enterkeyhint="next"
												bind:this={nameInput}
												bind:value={name}
												aria-labelledby="flow-question"
												aria-invalid={error ? true : undefined}
												aria-describedby={error ? 'step-error' : undefined}
												oninput={() => (error = '')}
												onkeydown={handleKeydown}
												class="absolute inset-x-0 bottom-0 w-full rounded-none border-0 bg-transparent px-0 py-3 text-2xl font-light tracking-tight text-text caret-accent outline-none focus:ring-0 md:text-3xl"
											/>
										{:else if step === 1}
											<textarea
												id="contact-message"
												bind:this={messageInput}
												bind:value={message}
												enterkeyhint="enter"
												data-lenis-prevent
												aria-labelledby="flow-question"
												aria-invalid={error ? true : undefined}
												aria-describedby={error ? 'step-error' : undefined}
												oninput={() => (error = '')}
												onkeydown={handleKeydown}
												class="h-full w-full resize-none overflow-y-auto overscroll-contain rounded-none border-0 bg-transparent px-0 py-3 text-xl leading-relaxed font-light tracking-tight text-text caret-accent outline-none focus:ring-0 md:text-2xl"
											></textarea>
										{:else}
											<input
												id="contact-email"
												type="email"
												autocomplete="email"
												autocapitalize="off"
												spellcheck="false"
												enterkeyhint="send"
												bind:this={emailInput}
												bind:value={email}
												readonly={status === 'sending'}
												aria-labelledby="flow-question"
												aria-invalid={error ? true : undefined}
												aria-describedby={error ? 'step-error' : undefined}
												oninput={() => (error = '')}
												onkeydown={handleKeydown}
												class="absolute inset-x-0 bottom-0 w-full rounded-none border-0 bg-transparent px-0 py-3 text-2xl font-light tracking-tight text-text caret-accent outline-none focus:ring-0 md:text-3xl"
											/>
										{/if}

										<span
											class="field-line absolute inset-x-0 bottom-0 h-px bg-text/15 transition-colors duration-150 group-focus-within:bg-accent"
											class:bg-accent={status === 'sending'}
										></span>
									</div>

									<div class="mt-2 min-h-5">
										{#if error}
											<p
												id="step-error"
												role="alert"
												class="step-error text-xs font-light text-red-400"
											>
												{error}
											</p>
										{/if}
									</div>

									<div class="relative mt-4 flex items-center">
										{#if step > 0}
											<button
												type="button"
												onclick={goBack}
												aria-label="Back"
												inert={status === 'sending'}
												data-collapsed={status === 'sending'}
												class="back-button flex h-11 shrink-0 cursor-pointer items-center justify-center overflow-hidden text-text-secondary hover:text-text focus-visible:text-accent active:scale-95"
											>
												<ArrowLeft size={16} />
											</button>
										{/if}

										<div class="ml-auto flex h-11 min-w-0 flex-1 items-center sm:flex-none">
											<button
												type="button"
												onclick={advance}
												aria-label={status === 'sending' ? 'Sending' : STEPS[step].action}
												aria-disabled={status === 'sending'}
												data-challenge={challengeVisible}
												class="action-button group flex h-11 w-full cursor-pointer items-center justify-between gap-3 border border-text/20 px-4 text-[10px] font-bold tracking-widest text-text uppercase hover:border-accent hover:bg-accent hover:text-accent-fg focus-visible:border-accent aria-disabled:cursor-wait aria-disabled:border-accent aria-disabled:bg-accent aria-disabled:text-accent-fg sm:w-auto"
											>
												<span class="action-labels">
													<span
														class="action-label"
														data-hidden={status === 'sending'}
														aria-hidden={status === 'sending'}>{STEPS[step].action}</span
													>
													<span
														class="action-label"
														data-hidden={status !== 'sending'}
														aria-hidden={status !== 'sending'}>Sending</span
													>
												</span>

												<span class="action-icons" aria-hidden="true">
													<span class="action-icon" data-hidden={status === 'sending'}>
														<ArrowRight
															size={14}
															class="transition-transform duration-200 group-hover:translate-x-0.5"
														/>
													</span>
													<span class="action-icon" data-hidden={status !== 'sending'}>
														<Spark
															size={14}
															playState={status === 'sending' ? 'running' : 'paused'}
														/>
													</span>
												</span>
											</button>
										</div>

										{#if step === 2}
											<div
												class="challenge-layer absolute right-0 bottom-0 left-0 z-10 mx-auto flex w-[300px] origin-bottom justify-center sm:right-0 sm:left-auto sm:mx-0 sm:origin-bottom-right"
												data-hidden={!challengeVisible}
												inert={!challengeVisible}
											>
												<div use:turnstileWidget class="w-full"></div>
											</div>
										{/if}
									</div>
								</div>
							</div>
						{/key}
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.landing {
		transition:
			opacity 420ms cubic-bezier(0.23, 1, 0.32, 1),
			transform 500ms cubic-bezier(0.23, 1, 0.32, 1),
			filter 420ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.landing.flow-open {
		opacity: 0.35;
		transform: scale(0.985);
		filter: blur(2px);
	}

	.landing-copy {
		animation: rise 600ms 80ms cubic-bezier(0.23, 1, 0.32, 1) both;
	}

	.landing-footer {
		animation: fade-in 500ms 160ms ease both;
	}

	.question {
		max-width: 14ch;
		min-height: 1.64em;
		font-size: clamp(2.5rem, 6.5vw, 6rem);
		font-weight: 700;
		line-height: 0.82;
		letter-spacing: -0.05em;
		text-transform: uppercase;
	}

	.word-mask {
		display: inline-block;
		overflow: hidden;
		vertical-align: bottom;
		/* Give glyph overhangs room inside the roll mask without changing word width. */
		padding-inline: 0.08em;
		margin-inline: -0.08em;
	}

	.word {
		display: inline-block;
		will-change: transform;
	}

	.field-line {
		transform-origin: left;
	}

	.action-button {
		transition:
			width 200ms cubic-bezier(0.23, 1, 0.32, 1),
			color 150ms ease,
			background-color 150ms ease,
			border-color 150ms ease,
			opacity 150ms ease,
			transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.action-button[data-challenge='true'] {
		opacity: 0;
	}

	@media (max-width: 639.98px) {
		.action-button[data-challenge='true'] {
			width: 300px;
			margin-inline: auto;
		}
	}

	.back-button {
		width: 2.75rem;
		margin-right: 0.5rem;
		margin-left: -0.5rem;
		transition:
			width 200ms cubic-bezier(0.23, 1, 0.32, 1),
			margin 200ms cubic-bezier(0.23, 1, 0.32, 1),
			opacity 150ms ease,
			color 150ms ease,
			transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.back-button[data-collapsed='true'] {
		width: 0;
		margin-right: 0;
		margin-left: 0;
		opacity: 0;
		pointer-events: none;
	}

	.action-button:active:not([aria-disabled='true']) {
		transform: scale(0.98);
	}

	.action-labels {
		display: grid;
		overflow: hidden;
	}

	.action-label {
		grid-area: 1 / 1;
		transition:
			opacity 190ms cubic-bezier(0.23, 1, 0.32, 1),
			transform 190ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.action-label[data-hidden='true'] {
		opacity: 0;
		transform: translateY(100%);
	}

	.action-label:first-child[data-hidden='true'] {
		transform: translateY(-100%);
	}

	.action-icons {
		display: grid;
	}

	.action-icon {
		grid-area: 1 / 1;
		display: grid;
		place-items: center;
		transition:
			opacity 160ms cubic-bezier(0.23, 1, 0.32, 1),
			transform 160ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.action-icon[data-hidden='true'] {
		opacity: 0;
		transform: scale(0.9);
	}

	/* Turnstile draws a bright 1px frame around the widget. Clip it so the
	   challenge reads as part of the form instead of a separate card. */
	.challenge-layer {
		clip-path: inset(2px);
		transition:
			opacity 200ms cubic-bezier(0.23, 1, 0.32, 1),
			transform 200ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.challenge-layer[data-hidden='true'] {
		pointer-events: none;
		opacity: 0;
		transform: scale(0.95);
	}

	.step-error {
		animation: error-in 180ms cubic-bezier(0.23, 1, 0.32, 1) both;
	}

	@keyframes error-in {
		from {
			opacity: 0;
			transform: translateY(-3px);
		}
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(16px);
		}
	}

	@keyframes fade-in {
		from {
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.landing {
			transition: opacity 200ms ease;
		}

		.landing.flow-open {
			transform: none;
			filter: none;
		}

		.landing-copy,
		.landing-footer {
			animation: fade-in 160ms ease both;
		}

		.action-label {
			transition: opacity 120ms ease;
		}

		.action-label[data-hidden='true'],
		.action-label:first-child[data-hidden='true'] {
			transform: none;
		}

		.back-button {
			transition:
				opacity 120ms ease,
				color 120ms ease;
		}

		.action-button {
			transition:
				color 120ms ease,
				background-color 120ms ease,
				border-color 120ms ease,
				opacity 120ms ease,
				transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
		}

		.action-icon {
			transition: opacity 120ms ease;
		}

		.action-icon[data-hidden='true'] {
			transform: none;
		}

		.challenge-layer {
			transition: opacity 160ms ease;
		}

		.challenge-layer[data-hidden='true'] {
			transform: none;
		}

		.step-error {
			animation: fade-in 120ms ease both;
		}
	}
</style>
