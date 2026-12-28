export const handler = async (event) => {
    // Auto-confirm only when explicitly enabled via env var.
    // ALLOW_AUTO_CONFIRM must be 'true' for this to take effect.
    // ⚠️  Never set this to 'true' in a real production environment.
    if (process.env.ALLOW_AUTO_CONFIRM === 'true') {
        event.response.autoConfirmUser = true;
        event.response.autoVerifyEmail = true;
    }
    return event;
};