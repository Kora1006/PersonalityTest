import { Button, Input, ScrollView, Text, View } from "@tarojs/components";
import Taro, { useDidShow, useLoad } from "@tarojs/taro";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../utils/request";
import { getRequestErrorMessage } from "../../utils/server-request";
import { storage } from "../../utils/storage";
import { syncLocalHistoryToServer } from "../../utils/trpc";
import {
	type AccountUser,
	getCurrentAccount,
	LOGIN_STAGE_LABELS,
	type LoginStage,
	loginWithWechat,
} from "../../utils/wechat-auth";
import "./index.scss";

type AccountStatus = "checking" | "signed-out" | "signed-in" | "unavailable";

function PolicyLinks() {
	return (
		<View className="policy-links">
			<Text onClick={() => Taro.navigateTo({ url: "/pages/terms/index" })}>
				《用户协议》
			</Text>
			<Text className="policy-separator">与</Text>
			<Text onClick={() => Taro.navigateTo({ url: "/pages/privacy/index" })}>
				《隐私政策》
			</Text>
		</View>
	);
}

function Profile({
	user,
	onLogout,
	onUpdate,
}: {
	user: AccountUser;
	onLogout: () => void;
	onUpdate: (user: AccountUser) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [name, setName] = useState(user.name);
	const [saving, setSaving] = useState(false);
	const savingRef = useRef(false);
	const saveName = async () => {
		if (savingRef.current) {
			return;
		}
		const nextName = name.trim();
		if (!nextName) {
			Taro.showToast({ title: "请输入昵称", icon: "none" });
			return;
		}
		savingRef.current = true;
		setSaving(true);
		try {
			await api.post("/api/auth/update-user", { name: nextName });
			const next = { ...user, name: nextName };
			storage.setUser(next);
			onUpdate(next);
			setEditing(false);
			Taro.showToast({ title: "昵称已更新", icon: "success" });
		} catch (error) {
			Taro.showToast({ title: getRequestErrorMessage(error), icon: "none" });
		} finally {
			savingRef.current = false;
			setSaving(false);
		}
	};
	const displayName = user.name === "微信测试用户" ? "微信用户" : user.name;
	return (
		<>
			<View className="profile-card">
				<View className="avatar">
					<Text>{(displayName || "我").charAt(0)}</Text>
				</View>
				<Text className="profile-name">{displayName || "微信用户"}</Text>
				<Text className="profile-caption">测评记录已关联当前账号</Text>
			</View>
			<View className="account-menu">
				<Button
					className="menu-item"
					onClick={() => Taro.switchTab({ url: "/pages/history/index" })}
				>
					<Text>我的测评历史</Text>
					<Text className="menu-arrow">›</Text>
				</Button>
				<Button
					className="menu-item"
					onClick={() => {
						setName(user.name);
						setEditing(!editing);
					}}
				>
					<Text>修改昵称</Text>
					<Text className="menu-arrow">›</Text>
				</Button>
			</View>
			{editing && (
				<View className="nickname-card">
					<Text className="field-label">昵称</Text>
					<Input
						className="nickname-input"
						maxlength={40}
						onInput={(event) => setName(event.detail.value)}
						placeholder="请输入昵称"
						value={name}
					/>
					<Button
						className="primary-button"
						disabled={saving}
						loading={saving}
						onClick={saveName}
					>
						保存昵称
					</Button>
				</View>
			)}
			<Button className="logout-button" onClick={onLogout}>
				退出登录
			</Button>
			<PolicyLinks />
		</>
	);
}

export default function Auth() {
	const [user, setUser] = useState<AccountUser | null>(() => storage.getUser());
	const [status, setStatus] = useState<AccountStatus>(() =>
		storage.getToken() ? "checking" : "signed-out"
	);
	const [stage, setStage] = useState<LoginStage | null>(null);
	const [error, setError] = useState("");
	const busy = useRef(false);
	const checking = useRef(false);
	const generation = useRef(0);
	const mounted = useRef(true);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			generation.current++;
		};
	}, []);
	useLoad(() => {
		Taro.setNavigationBarTitle({ title: "我的" });
	});

	const refreshAccount = useCallback(async () => {
		if (busy.current || checking.current) {
			return;
		}
		checking.current = true;
		const current = ++generation.current;
		setError("");
		setStatus(storage.getToken() ? "checking" : "signed-out");
		try {
			const account = await getCurrentAccount();
			if (!mounted.current || current !== generation.current) {
				return;
			}
			setUser(account);
			setStatus(account ? "signed-in" : "signed-out");
		} catch (failure) {
			if (!mounted.current || current !== generation.current) {
				return;
			}
			setStatus("unavailable");
			setError(getRequestErrorMessage(failure));
		} finally {
			checking.current = false;
		}
	}, []);
	useDidShow(() => {
		refreshAccount().catch(() => undefined);
	});

	const handleLogin = async () => {
		if (busy.current || checking.current) {
			return;
		}
		busy.current = true;
		setError("");
		try {
			const account = await loginWithWechat((next) => {
				if (mounted.current) {
					setStage(next);
				}
			});
			if (!mounted.current) {
				return;
			}
			setUser(account);
			setStatus("signed-in");
			syncLocalHistoryToServer().catch(() => undefined);
			Taro.showToast({ title: "登录成功", icon: "success" });
		} catch (failure) {
			if (mounted.current) {
				setError(getRequestErrorMessage(failure));
			}
		} finally {
			busy.current = false;
			if (mounted.current) {
				setStage(null);
			}
		}
	};

	const handleLogout = () => {
		Taro.showModal({
			title: "退出登录",
			content: "退出后仍可使用本地测评，云端记录保留在当前账号中。",
			success: (result) => {
				if (!result.confirm) {
					return;
				}
				generation.current++;
				storage.clearToken();
				setUser(null);
				setError("");
				setStatus("signed-out");
			},
		});
	};

	if (status === "signed-in" && user) {
		return (
			<ScrollView className="auth-page auth-profile" scrollY>
				<Profile onLogout={handleLogout} onUpdate={setUser} user={user} />
			</ScrollView>
		);
	}

	let buttonLabel = "同意协议并微信登录";
	if (status === "checking") {
		buttonLabel = "正在检查…";
	} else if (status === "unavailable") {
		buttonLabel = "重新检查";
	} else if (stage) {
		buttonLabel = "正在登录…";
	}
	const isBusy = stage !== null || status === "checking";

	return (
		<View className="auth-page auth-entry">
			<View className="entry-brand">
				<Text className="brand-name">DISC</Text>
				<Text className="brand-caption">职业性格测评</Text>
			</View>
			<View className="entry-controls">
				{error && <Text className="entry-error">{error}</Text>}
				<Button
					className="primary-button entry-login"
					disabled={isBusy}
					loading={isBusy}
					onClick={status === "unavailable" ? refreshAccount : handleLogin}
				>
					{buttonLabel}
				</Button>
				{stage && (
					<Text className="entry-progress">{LOGIN_STAGE_LABELS[stage]}</Text>
				)}
				<View className="entry-agreement">
					<Text className="agreement-hint">点击即同意</Text>
					<PolicyLinks />
				</View>
				<Button
					className="entry-skip text-button"
					disabled={isBusy}
					onClick={() => Taro.switchTab({ url: "/pages/index/index" })}
				>
					暂不登录
				</Button>
			</View>
		</View>
	);
}
