import { Router } from "express";
import { Role } from "@prisma/client";
import { ReportController } from "../controllers/report.controller";
import { authenticate } from "../middleware/auth.middleware";
import { authorize } from "../middleware/rbac.middleware";

export const reportRouter = Router();

reportRouter.get("/medication", authenticate, authorize(Role.BEMOR), ReportController.medication);
