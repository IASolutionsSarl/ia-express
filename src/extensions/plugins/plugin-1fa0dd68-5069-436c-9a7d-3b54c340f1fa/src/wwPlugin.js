import { createClient } from '@supabase/supabase-js';
import { getCurrentSupabaseSettings, resolveRuntimeProjectUrl } from './helpers/environmentConfig';

export default {
    privateInstance: null,
    publicInstance: null,
    /*=============================================m_ÔÔ_m=============================================\
        Plugin API
    \================================================================================================*/
    async _onLoad(settings) {
        const config = getCurrentSupabaseSettings('supabaseAuth');

        /* wwFront:start */
        await this.load(config.projectUrl, config.publicApiKey);
        /* wwFront:end */
    },
    async _initAuth() {
        await this.refreshAuthUser();
        // A redirect can emit SIGNED_IN while the initial roles request is pending.
        // The router needs the user from the latest event before it checks a private page.
        while (this.pendingAuthRefresh) await this.pendingAuthRefresh;
    },
    _getUserRoles() {
        return this.user?.roles || [];
    },
    _matchRoles(roles) {
        return roles.every(role => this.user?.roles?.map(({ id }) => id).includes(role));
    },
    /*=============================================m_ÔÔ_m=============================================\
        Auth API
    \================================================================================================*/
    /*=============================================m_ÔÔ_m=============================================\
        Supabase Auth API
    \================================================================================================*/
    async load(projectUrl, publicApiKey, privateApiKey = null) {
        try {
            const config = getCurrentSupabaseSettings('supabaseAuth');
            const runtimeProjectUrl = resolveRuntimeProjectUrl(config) || projectUrl;
            const effectivePublicKey = config?.publicApiKey || publicApiKey;
            if (!runtimeProjectUrl || !effectivePublicKey) return;


            let auth = { storageKey: wwLib.wwWebsiteData.info.id };
            const client = createClient(runtimeProjectUrl, effectivePublicKey, { auth });
            this.authRevision = (this.authRevision || 0) + 1;
            this.publicInstance = client;

            // The same public instance must be shared between supabase and supabase auth
            if (wwLib.wwPlugins.supabase) wwLib.wwPlugins.supabase.syncInstance();
            if (!this.privateInstance && !this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
            client.auth.onAuthStateChange((event, session) => {
                if (client !== this.publicInstance) return;
                if (event === 'SIGNED_IN' && session?.user?.id !== this.authSubject) {
                    this.authRevision++;
                    this.authSubject = session?.user?.id;
                }
                if (event === 'SIGNED_OUT' || event === 'USER_DELETED') return clearLocalUser(this);
                if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
                    const refresh = this.refreshAuthUser(session);
                    this.pendingAuthRefresh = refresh;
                    const finished = () => {
                        if (this.pendingAuthRefresh === refresh) this.pendingAuthRefresh = null;
                    };
                    // The SDK releases its internal lock after this callback returns.
                    refresh.then(finished, finished);
                }
                if (event == 'TOKEN_REFRESHED') {
                    setCookies(session);
                }
            });
        } catch (err) {
            this.publicInstance = null;
            this.privateInstance = null;
            this.doc = null;
            wwLib.wwLog.error(err);
        }
    },
    async signUp({ type = 'email', email, phone, channel, password, metadata, redirectPage, captchaToken }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        try {
            const user_metadata = Array.isArray(metadata)
                ? metadata.reduce((obj, item) => ({ ...obj, [item.key]: item.value }), {})
                : metadata;
            const emailRedirectTo = redirectPage && appReturnUrl(redirectPage, true);

            const { data, error } = await this.publicInstance.auth.signUp(
                type === 'email'
                    ? { email, password, options: { captchaToken, data: user_metadata, emailRedirectTo } }
                    : { phone, password, options: { channel, captchaToken, data: user_metadata, emailRedirectTo } }
            );
            if (error) throw new Error(error.message, { cause: error });
            return data;
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },

    async signInEmail({ email, password, captchaToken }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (!email || !password) throw new Error('Email and Password are required.');
        try {
            const { data, error } = await this.publicInstance.auth.signInWithPassword({
                email,
                password,
                options: { captchaToken },
            });
            if (error) throw new Error(error.message, { cause: error });
            return await this.refreshAuthUser(data?.session);
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },
    async signInPhone({ phone, password, captchaToken }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (!phone || !password) throw new Error('Phone and Password are required.');
        try {
            const { data, error } = await this.publicInstance.auth.signInWithPassword({
                phone,
                password,
                options: { captchaToken },
            });
            if (error) throw new Error(error.message, { cause: error });
            return await this.refreshAuthUser(data?.session);
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },
    async signInOIDC({ token, provider, access_token, accessToken, nonce, captchaToken }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (!token || !provider) throw new Error('Token and Provider are required.');
        try {
            const { data, error } = await this.publicInstance.auth.signInWithIdToken({
                token,
                provider,
                access_token: access_token ?? accessToken,
                nonce,
                options: { captchaToken },
            });
            if (error) throw new Error(error.message, { cause: error });
            return await this.refreshAuthUser(data?.session);
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },
    async signInMagicLink({ email, redirectPage, captchaToken }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (!email) throw new Error('Email is required.');
        const emailRedirectTo = appReturnUrl(redirectPage, true);

        const { data, error } = await this.publicInstance.auth.signInWithOtp({
            email,
            options: { emailRedirectTo, captchaToken },
        });
        if (error) throw new Error(error.message, { cause: error });
        return data;
    },
    async signInOTP({ type = 'phone', email, phone, channel, captchaToken, shouldCreateUser = true }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (type === 'email' && !email) throw new Error('Email is required.');
        else if (type === 'phone' && !phone) throw new Error('Phone is required.');

        try {
            const { data, error } = await this.publicInstance.auth.signInWithOtp(
                type === 'email'
                    ? { email, options: { captchaToken, shouldCreateUser } }
                    : { phone, options: { channel, captchaToken, shouldCreateUser } }
            );
            if (error) throw new Error(error.message, { cause: error });
            return data?.session ? await this.refreshAuthUser(data?.session) : data;
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },
    async signInProvider({ provider, redirectPage, queryParams, scopes, skipBrowserRedirect }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (!provider) throw new Error('Provider is required.');
        try {
            const options = {
                scopes,
                queryParams: Array.isArray(queryParams)
                    ? Object.fromEntries(queryParams.map(param => [param.key, param.value]))
                    : queryParams,
                skipBrowserRedirect,
            };
            const { data, error } = await this.publicInstance.auth.signInWithOAuth({
                provider,
                options: { ...options, redirectTo: appReturnUrl(redirectPage) },
            });
            if (error) throw new Error(error.message, { cause: error });
            return data;
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },
    async signInSSO({ domain, providerId }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (!domain && !providerId) throw new Error('Domain or ProviderId is required.');

        try {
            const input = domain ? { domain } : { providerId };
            const { data, error } = await this.publicInstance.auth.signInWithSSO(input);

            if (error) throw new Error(error.message, { cause: error });
            if (data?.url) {
                // redirect the user to the identity provider's authentication flow
                window.location.href = data.url;
            }
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },
    async verifyOTP({ type, email, phone, token, tokenHash }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        const isEmail = ['email', 'recovery', 'invite', 'email_change'].includes(type);
        const isPhone = ['sms', 'phone_change'].includes(type);
        if (isEmail && !email) throw new Error('Email is required.');
        else if (isPhone && !phone) throw new Error('Phone is required.');
        try {
            const {
                data: { session },
                error,
            } = await this.publicInstance.auth.verifyOtp({
                type,
                ...(isEmail ? { email } : null),
                ...(isPhone ? { phone } : null),
                ...(token ? { token } : null),
                ...(tokenHash ? { token_hash: tokenHash } : null),
            });
            if (error) throw new Error(error.message, { cause: error });
            return await this.refreshAuthUser(session);
        } catch (err) {
            wwLib.wwLog.error(err);
            throw err;
        }
    },

    async resendOTP({ type, email, phone, redirectPage }) {
        const isEmail = ['signup', 'email_change'].includes(type);
        const isPhone = ['sms', 'phone_change'].includes(type);
        if (isEmail && !email) throw new Error('Email is required.');
        else if (isPhone && !phone) throw new Error('Phone is required.');
        const redirectTo = appReturnUrl(redirectPage, isEmail);
        const { data, error } = await this.publicInstance.auth.resend({
            type,
            ...(isEmail ? { email } : null),
            ...(isPhone ? { phone } : null),
            options: {
                emailRedirectTo: redirectTo,
            },
        });
        if (error) throw new Error(error.message, { cause: error });
        return data;
    },

    async signOut() {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');

        const client = this.publicInstance;
        this.authRevision = (this.authRevision || 0) + 1;
        const revision = this.authRevision;
        const { error } = await client.auth.signOut();
        if (error) {
            const { data, error: sessionError } = await client.auth.getSession();
            if (sessionError || data?.session) throw new Error(error.message, { cause: error });
            // The SDK removed the local session even though global revocation failed.
        }
        if (client === this.publicInstance && this.authRevision === revision) clearLocalUser(this);
    },
    // Ensure Retro compatibility for the workflow action fetchUser
    fetchUser() {
        return this.refreshAuthUser();
    },
    async refreshAuthUser(_session) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');

        const client = this.publicInstance;
        const revision = this.authRevision;
        const { data } = await client.auth.getSession();
        if (client !== this.publicInstance || revision !== this.authRevision) return false;
        const session = data.session;
        if (_session && _session.user?.id !== session?.user?.id) return false;
        const user = session?.user;
        const currentUser = wwLib.wwVariable.getValue(`${this.id}-user`);
        if (!user) {
            clearLocalUser(this);
            return false;
        }
        const roles = await this.getUserRoles(user.id);
        if (client !== this.publicInstance || revision !== this.authRevision) return false;
        const { data: current } = await client.auth.getSession();
        if (client !== this.publicInstance || revision !== this.authRevision || current.session?.user?.id !== user.id)
            return false;
        const latest = current.session;
        return publishSession(this, latest, currentUser, roles);
    },
    async getUserRoles(userId) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        const roles = this.settings.publicData.userRoleTable
            ? (
                  await this.publicInstance
                      .from(this.settings.publicData.userRoleTable)
                      .select(`role:${this.settings.publicData.userRoleTableRoleColumn || 'roleId'}(*)`)
                      .eq(this.settings.publicData.userRoleTableUserColumn || 'userId', userId)
              ).data.map(({ role }) => role)
            : [];
        return roles;
    },
    async updateUserMeta({ email, phone, metadata }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');

        const user_metadata = (metadata || []).reduce((obj, item) => ({ ...obj, [item.key]: item.value }), {});

        const { data: result, error } = await this.publicInstance.auth.updateUser({
            email,
            phone,
            data: user_metadata,
        });
        if (error) throw new Error(error.message, { cause: error });
        return result;
    },
    async updateUserPassword({ oldPassword, newPassword }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        if (!this.user) throw new Error('User not authenticated.');

        const { error: signInError } = await this.publicInstance.auth.signInWithPassword({
            ...(this.user.email ? { email: this.user.email } : this.user.phone ? { phone: this.user.phone } : null),
            password: oldPassword,
        });
        if (signInError) throw new Error(signInError.message, { cause: signInError });

        const { data: result, error } = await this.publicInstance.auth.updateUser({
            password: newPassword,
            current_password: oldPassword,
        });
        if (error) throw new Error(error.message, { cause: error });
        return result;
    },
    async resetPasswordForEmail({ email, redirectPage }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        const redirectTo = appReturnUrl(redirectPage, true);
        const { error } = await this.publicInstance.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw new Error(error.message, { cause: error });
    },
    async confirmPassword({ newPassword }) {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        const { data } = await this.publicInstance.auth.getSession();
        if (!data?.session?.access_token) throw new Error('No access token provided.');

        const { error } = await this.publicInstance.auth.updateUser({ password: newPassword });
        if (error) throw new Error(error.message, { cause: error });
    },
    async refreshSession() {
        if (!this.publicInstance) throw new Error('Invalid Supabase Auth configuration.');
        const client = this.publicInstance;
        const revision = this.authRevision;
        const { data, error } = await client.auth.refreshSession();
        if (error) throw new Error(error.message, { cause: error });
        if (client !== this.publicInstance || revision !== this.authRevision || !data.session?.user) return;
        const currentUser = wwLib.wwVariable.getValue(`${this.id}-user`);
        if (currentUser?.id === data.session.user.id) {
            publishSession(this, data.session, currentUser, currentUser.roles);
        } else {
            await this.refreshAuthUser(data.session);
        }
    },
};


// Email links open in a new tab and keep the editor page URL used before isolation,
// so existing Supabase redirect allow lists keep working. The editor forwards the
// link's query to the canvas. Older editors redirect providers to the canvas itself.
function appReturnUrl(page, email = false) {
    return wwLib.manager
        ? `${window.location.origin}/${page}`
        : `${window.location.origin}${wwLib.wwPageHelper.getPagePath(page)}`;
}

function publishSession(plugin, session, previous, roles) {
    const sameUser = previous?.id === session.user.id ? previous : undefined;
    const user = {
        ...session.user,
        roles,
        _session: {
            access_token: session.access_token,
            expires_in: session.expires_in,
            expires_at: session.expires_at,
            provider_token: session.provider_token || sameUser?._session?.provider_token,
            refresh_token: session.refresh_token,
            token_type: session.token_type,
        },
    };
    plugin.user = user;
    plugin.isAuthenticated = true;
    setCookies(session);
    return user;
}

function clearLocalUser(plugin) {
    plugin.authRevision = (plugin.authRevision || 0) + 1;
    plugin.authSubject = null;
    plugin.user = null;
    plugin.isAuthenticated = false;
    const path = wwLib.manager ? '/' + wwLib.wwWebsiteData.info.id : '/';
    // Older Safari versions stored the cookies with a leading dot.
    for (const domain of [window.location.hostname, '.' + window.location.hostname]) {
        for (const name of ['sb-access-token', 'sb-refresh-token']) {
            window.vm.config.globalProperties.$cookie.removeCookie(name, { path, domain });
        }
    }
}

const setCookies = session => {
    const path = wwLib.manager ? '/' + wwLib.wwWebsiteData.info.id : '/';
    window.vm.config.globalProperties.$cookie.setCookie('sb-access-token', session.access_token, {
        expire: session.expires_in,
        path,
        domain: window.location.hostname,
        secure: true,
        sameSite: 'Lax',
    });
    window.vm.config.globalProperties.$cookie.setCookie('sb-refresh-token', session.refresh_token, {
        expire: '1y',
        path,
        domain: window.location.hostname,
        secure: true,
        sameSite: 'Lax',
    });
};

