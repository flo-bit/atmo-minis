import { defineEnvVars } from '@sveltejs/kit/env';

// Optional, so that the app builds where they are not set (the deployment's build has no
// secrets). The OAuth library refuses to run without the ones a deployment needs.
const optional = { schema: (value: string | undefined) => value || undefined };

export const variables = defineEnvVars({
	ORIGIN: optional,
	COOKIE_SECRET: optional,
	CLIENT_ASSERTION_KEY: optional
});
// MOCK_ACCOUNT (the pretend account, `server/mock.ts`) is read from the Worker's own variables,
// under `vite dev` alone; nothing declares it for a build.
