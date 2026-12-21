import { Request, Response, NextFunction } from "express";
import { requireUser } from "@/lib/request-guards";
import { UserService } from "./user.service";

export class UserController {
  constructor(private readonly _service: UserService) {}

  listOptions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const data = await this._service.listOptions(user.companyUid, user);
      res.status(200).json({ ok: true, data });
    } catch (error) {
      next(error);
    }
  };
}
