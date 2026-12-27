import type { Metadata } from "next";
import { NeonPasswordResetScreen } from "@/components/NeonPasswordReset";

export const metadata: Metadata = {
  title: "Password အသစ်သတ်မှတ်ရန် · Big Big",
  referrer: "no-referrer",
};

export default function ResetPasswordPage() {
  return <NeonPasswordResetScreen />;
}
