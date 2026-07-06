import { PrismaClient } from "@/generated/client";
import { IAuthRepository, AuthUserEntity } from "../../domain/auth.repository.interface";
import { UserInfo, UserToken } from "@/generated/client";

export class AuthRepository implements IAuthRepository {
  constructor(private readonly prisma: PrismaClient) { }

  async findUserByLoginId(loginId: string): Promise<UserInfo | null> {
    return this.prisma.userInfo.findUnique({ where: { loginId } });
  }

  async findUserByUid(uid: string): Promise<AuthUserEntity | null> {
    return this.prisma.userInfo.findUnique({
      where: { uid },
      omit: { password: true },
    });
  }

  async saveRefreshToken(
    userUid: string,
    token: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.prisma.userToken.create({
      data: { userUid, refreshToken: token, expiresAt },
    });
  }

  async findRefreshToken(token: string): Promise<UserToken | null> {
    return this.prisma.userToken.findUnique({
      where: { refreshToken: token },
    });
  }

  async deleteRefreshToken(token: string): Promise<void> {
    await this.prisma.userToken.delete({ where: { refreshToken: token } });
  }

  async deleteAllRefreshTokens(userUid: string): Promise<void> {
    await this.prisma.userToken.deleteMany({ where: { userUid } });
  }
}