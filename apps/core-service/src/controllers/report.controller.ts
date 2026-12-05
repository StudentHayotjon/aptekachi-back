import { NextFunction } from "express";
import { ReportService } from "../services/report.service";
import { MedicationReportResponse, medicationReportQuerySchema } from "../dtos/report.dto";
import { AuthedRequest, ResType } from "../types/express.types";
import { AppError } from "../utils/app-error.util";

export class ReportController {
    public static async medication(req: AuthedRequest, res: ResType<MedicationReportResponse>, next: NextFunction): Promise<void> {
        try {
            if (!req.user) {
                throw new AppError(401, "Avtorizatsiyadan o'tilmagan");
            }
            const parsed = medicationReportQuerySchema.safeParse(req.query);
            if (!parsed.success) {
                throw new AppError(400, parsed.error.issues.map((issue) => issue.message).join(", "));
            }
            const result = await ReportService.medication(req.user.sub, parsed.data);
            res.status(200).json({ success: true, message: "OK", data: result });
        } catch (error) {
            next(error);
        }
    }
}
