import { HomeContent } from "@/components/home-content";
import { appName } from "@/lib/app-name";

export default function Home() {
  return <HomeContent name={appName()} />;
}
