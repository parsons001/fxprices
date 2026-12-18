import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { oauthProvider } from "@better-auth/oauth-provider";
import { admin, customSession, jwt } from "better-auth/plugins";
import { adminAc, defaultAc, userAc } from "better-auth/plugins/admin/access";
import { ObjectId } from "mongodb";
import nodemailer from "nodemailer";
import { getDatabase } from "./db/mongodb.js";

let authPromise;

function requiredEnv(name) {
  const value = process.env[name];
  if (!value)
    throw new Error(`Missing required authentication setting: ${name}`);
  return value;
}

async function sendEmail({ to, subject, text }) {
  const transporter = nodemailer.createTransport({
    host: requiredEnv("SMTP_HOST"),
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: {
      user: requiredEnv("SMTP_USER"),
      pass: requiredEnv("SMTP_PASSWORD"),
    },
  });
  await transporter.sendMail({
    from: requiredEnv("SMTP_FROM"),
    to,
    subject,
    text,
  });
}

async function createAuth() {
  const [secret, baseURL, googleClientId, googleClientSecret] = [
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  ].map(requiredEnv);
  const mcpResource = new URL("/api/mcp", baseURL).href;
  const database = await getDatabase();

  return betterAuth({
    secret,
    baseURL,
    trustedOrigins: [
      ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "").split(","),
      ...(process.env.NODE_ENV === "production"
        ? []
        : ["http://localhost:3000", "http://127.0.0.1:3000"]),
    ]
      .map((origin) => origin.trim())
      .filter(Boolean),
    database: mongodbAdapter(database),
    account: {
      modelName: "auth_accounts",
    },
    user: {
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          await sendEmail({
            to: user.email,
            subject: "Confirm your FX Compare email change",
            text: `A request was made to change your email address to ${newEmail}.\n\nConfirm this change:\n\n${url}\n\nIf you did not request this change, you can ignore this email.`,
          });
        },
      },
    },
    plugins: [
      customSession(async ({ user, session }) => {
        const account = await database
          .collection("user")
          .findOne(
            { _id: new ObjectId(user.id) },
            { projection: { quotePreferences: 1 } },
          );
        return {
          ...session,
          user: {
            ...user,
            quotePreferences: account?.quotePreferences ?? null,
          },
        };
      }),
      jwt(),
      admin({
        defaultRole: "standard",
        adminRoles: ["admin"],
        bannedUserMessage:
          "This account has been suspended. Please contact support if you believe this is a mistake.",
        ac: defaultAc,
        roles: {
          standard: userAc,
          subscribed: userAc,
          admin: adminAc,
        },
      }),
      oauthProvider({
        loginPage: "/sign-in",
        consentPage: "/oauth/consent",
        scopes: ["mcp:read"],
        enforcePerClientResources: false,
        resources: [
          {
            identifier: mcpResource,
            name: "FX Compare quote data",
            accessTokenTtl: 3600,
            allowedScopes: ["mcp:read"],
          },
        ],
        grantTypes: ["authorization_code", "refresh_token"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        allowPublicClientPrelogin: true,
        clientRegistrationDefaultApplicationType: "infer",
      }),
    ],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({
          to: user.email,
          subject: "Reset your FX Compare password",
          text: `Use this link to reset your password:\n\n${url}\n\nIf you did not request a password reset, you can ignore this email.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail({
          to: user.email,
          subject: "Verify your FX Compare email",
          text: `Verify your email address to access FX Compare:\n\n${url}`,
        });
      },
    },
    socialProviders: {
      google: {
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        requireEmailVerification: true,
      },
    },
  });
}

export function getAuth() {
  authPromise ??= createAuth().catch((error) => {
    authPromise = undefined;
    throw error;
  });
  return authPromise;
}
