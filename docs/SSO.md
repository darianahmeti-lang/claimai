# Single sign-on (OpenID Connect)

Staff of a customer can sign in to ClaimAI with their company account,
through the customer's own identity provider: Microsoft Entra ID, Google
Workspace, Okta, Keycloak, or any other provider that speaks OpenID Connect.
SAML-only providers and SCIM provisioning are not supported.

## How it works

1. On the login page the user enters their business email and chooses
   **Mit Firmenkonto anmelden**.
2. ClaimAI looks up which tenant's connection covers the email's domain and
   sends the browser to that provider. This uses the authorization code flow
   with PKCE (S256), `state` and `nonce`. The login state travels in an
   encrypted, 10-minute cookie.
3. The provider sends the browser back to `/api/v1/auth/sso/callback`.
   ClaimAI exchanges the code and validates the ID token: signature, issuer,
   audience, expiry and nonce. It then:
   - reads the address from `email`, or else from `preferred_username` (Entra ID);
   - **accepts it only if its domain is one assigned to this connection**;
   - signs in the matching account, in that tenant.
4. The session lands in the tenant whose provider vouched for the user.
   Successful and refused attempts are recorded in that tenant's audit log
   (`USER_LOGIN` with `method: "sso"`, `FAILED_LOGIN` with `stage: "sso"`).

Who is let in:

| Situation | Result |
|---|---|
| Address outside the connection's domains | refused, even if the account exists |
| Super admin account | always refused; super admins use password + MFA |
| Active member of the tenant | signed in |
| Invited member | invitation accepted, signed in |
| Disabled membership or deleted account | refused |
| Account exists but is not a member of the tenant | refused, or added with the default role if auto-provisioning is on |
| No account yet | refused, or created with the default role if auto-provisioning is on |

Automatic provisioning never grants `TENANT_ADMIN`.

## Setting up a customer

Only a super admin can configure a connection: **Admin → Mandanten → SSO**.
A connection's email domains decide which addresses a provider may sign in,
so a tenant admin must not be able to claim one.

1. **Verify the customer owns each domain** before you assign it (for example
   a DNS TXT record they add on request, or written confirmation from their
   IT). A domain can belong to one tenant only.
2. In the customer's provider, register a web application:
   - Redirect URI: shown on the SSO page, `https://<app>/api/v1/auth/sso/callback`
   - Scopes: `openid email profile`
   - Client authentication: client secret (`client_secret_post`)
3. Enter on the SSO page:
   - **Issuer URL**, for example:
     - Entra ID: `https://login.microsoftonline.com/<tenant-id>/v2.0`
     - Google: `https://accounts.google.com`
     - Okta: `https://<org>.okta.com`
   - **Client ID** and **client secret** from the registration
   - **Email domains**, the role for auto-provisioned accounts, and whether
     password login is refused for these domains.
4. Saving an active connection fetches the provider's discovery document, so
   a wrong issuer URL is caught right away. The client secret is stored
   encrypted and never shown again.
5. Set `FEATURE_SSO=true` (Terraform: `feature_sso = true`) for the
   environment.

## Security notes

- In production the issuer and every endpoint its discovery document names
  must be public `https` addresses. Requests to internal, loopback or
  cloud-metadata addresses are blocked. Outside production a provider on
  localhost is allowed, for development and the end-to-end tests
  (`e2e/support/mock-oidc.ts`).
- The client secret and the login state are encrypted with keys derived from
  `SESSION_SECRET`. Rotating it makes stored client secrets unreadable; enter
  them again afterwards.
- ClaimAI's own TOTP is not asked for on an SSO login; the provider enforces
  its own MFA. Sessions record `mfaVerified: false` and `authMethod: "sso"`,
  and an SSO session meets ClaimAI's MFA requirement (admins, or a tenant
  that requires it for everyone). Make sure the customer's provider really
  requires a second factor for these users — ClaimAI cannot see that.
- **Deprovisioning:** disabling a person at the provider stops new logins.
  An open ClaimAI session stays valid until it expires (`SESSION_TTL_HOURS`,
  12 h by default). There is no single logout and no SCIM. To cut access at
  once, disable the membership in ClaimAI as well.
- With **Passwort-Login sperren** on, password login for the connection's
  domains is refused, so leaving the company also ends access to ClaimAI.
  Super admins are exempt.
