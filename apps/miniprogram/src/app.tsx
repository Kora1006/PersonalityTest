import { useLaunch } from "@tarojs/taro";
import type { PropsWithChildren } from "react";
import { initializeCloud } from "./utils/server-request";
import "./app.scss";

export default function App({ children }: PropsWithChildren) {
	useLaunch(() => {
		try {
			initializeCloud();
		} catch (error) {
			console.error("云托管初始化失败:", error);
		}
	});
	return children;
}
