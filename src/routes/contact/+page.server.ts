import { fail } from '@sveltejs/kit';
import type { Actions } from './$types';
import { Resend } from 'resend';
import { env } from '$env/dynamic/private';

const TURNSTILE_ACTION = 'contact';

// Turnstile authorizes a hostname and all of its subdomains, so mirror that:
// an entry like `pedrolunet.dev` also covers `www.pedrolunet.dev`.
function isAllowedHostname(hostname: string, allowed: Set<string>) {
	for (const entry of allowed) {
		if (hostname === entry || hostname.endsWith(`.${entry}`)) return true;
	}
	return false;
}

export const actions: Actions = {
	default: async ({ request, getClientAddress }) => {
		const formData = await request.formData();
		const name = formData.get('name') as string;
		const email = formData.get('email') as string;
		const message = formData.get('message') as string;
		const turnstileToken = formData.get('cf-turnstile-response');
		const values = { name, email, message };

		const expectedHostnames = new Set(
			(env.TURNSTILE_HOSTNAMES ?? '')
				.split(',')
				.map((hostname) => hostname.trim())
				.filter(Boolean)
		);

		if (
			!env.TURNSTILE_SECRET ||
			expectedHostnames.size === 0 ||
			typeof turnstileToken !== 'string' ||
			turnstileToken.length === 0 ||
			turnstileToken.length > 2048
		) {
			return fail(403, { error: 'Verification failed. Please try again.', values });
		}

		let verification: { success?: boolean; action?: string; hostname?: string };
		try {
			const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				signal: AbortSignal.timeout(10_000),
				body: new URLSearchParams({
					secret: env.TURNSTILE_SECRET,
					response: turnstileToken,
					remoteip: getClientAddress()
				})
			});
			if (!response.ok) throw new Error(`siteverify returned ${response.status}`);
			verification = await response.json();
		} catch (err) {
			console.error('Turnstile verification error:', err);
			return fail(403, { error: 'Verification failed. Please try again.', values });
		}

		if (
			verification.success !== true ||
			verification.action !== TURNSTILE_ACTION ||
			typeof verification.hostname !== 'string' ||
			!isAllowedHostname(verification.hostname, expectedHostnames)
		) {
			return fail(403, { error: 'Verification failed. Please try again.', values });
		}

		if (!name || !email || !message) {
			return fail(400, {
				missing: true,
				error: 'All fields are required',
				values
			});
		}

		const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
		if (!emailRegex.test(email)) {
			return fail(400, {
				invalidEmail: true,
				error: 'Invalid email format',
				values
			});
		}

		if (!env.RESEND_API_KEY) {
			console.error('RESEND_API_KEY missing');
			return fail(500, { error: 'Server misconfiguration', values });
		}

		const resend = new Resend(env.RESEND_API_KEY);

		try {
			const result = await resend.emails.send({
				from: 'Portfolio Contact <contact@pedrolunet.dev>',
				to: [env.CONTACT_EMAIL || 'hello@pedrolunet.dev'],
				replyTo: email,
				subject: `[Portfolio] Message from ${name}`,
				html: `
          <div style="font-family: sans-serif; padding: 20px;">
            <h2>New Inquiry</h2>
            <p><strong>Name:</strong> ${name}</p>
            <p><strong>Email:</strong> ${email}</p>
            <p><strong>Message:</strong><br/>${message.replace(/\n/g, '<br>')}</p>
          </div>
        `
			});

			if (result.error) {
				console.error('Resend Error:', result.error);
				return fail(500, { error: 'Failed to send email', values });
			}

			return { success: true };
		} catch (err) {
			console.error('Unexpected Error:', err);
			return fail(500, { error: 'Internal Server Error', values });
		}
	}
};
