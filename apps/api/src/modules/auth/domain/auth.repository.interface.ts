import { User, UserToken } from "@/generated/client";

export type AuthUserEntity = Omit<User, "password">;

export interface IAuthRepository {
  findUserByLoginId(loginId: string): Promise<User | null>;
  findUserById(id: string): Promise<AuthUserEntity | null>;
  saveRefreshToken(userId: string, token: string, expiresAt: Date): Promise<void>;
  findRefreshToken(token: string): Promise<UserToken | null>;
  deleteRefreshToken(token: string): Promise<void>;
  deleteAllRefreshTokens(userId: string): Promise<void>;
}