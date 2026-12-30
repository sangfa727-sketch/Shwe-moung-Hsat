import App from "@/components/App";
import OwnerApp from "@/components/OwnerApp";

export default function Page() {
  return process.env.NEXT_PUBLIC_OWNER_ANDROID === "true" ? <OwnerApp /> : <App />;
}
