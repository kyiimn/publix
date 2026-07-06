import { PrismaClient } from "@/generated/client";
import { IAuthRepository, AuthUserEntity } from "../../domain/auth.repository.interface";
import { User, UserToken } from "@/generated/client";

export class AuthRepository implements IAuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findUserByLoginId(loginId: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { loginId } });
  }

  async findUserById(id: string): Promise<AuthUserEntity | null> {
    return this.prisma.user.findUnique({
      where: { id },
      omit: { password: true },
    });
  }

  async saveRefreshToken(
    userId: string,
    token: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.prisma.userToken.create({
      data: { userId, refreshToken: token, expiresAt },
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

  async deleteAllRefreshTokens(userId: string): Promise<void> {
    await this.prisma.userToken.deleteMany({ where: { userId } });
  }
}