import type { CookieOptions } from "express";
import { readIntEnv } from "@publix/core";

const REFRESH_COOKIE_MAX_AGE = readIntEnv("JWT_REFRESH_EXPIRE", 1209600) * 1000;
const IS_PRODUCTION = process.env.NODE_ENV === "production";

export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: IS_PRODUCTION,
  sameSite: "lax",
  path: "/",
  maxAge: REFRESH_COOKIE_MAX_AGE,
};

export const ACCESS_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: IS_PRODUCTION,
  sameSite: "lax",
  path: "/",
};
