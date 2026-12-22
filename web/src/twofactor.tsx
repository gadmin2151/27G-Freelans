import { Check, Copy } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Dialog, securityAction, useMutation, useStore } from "./core";
import "./twofactor.css";

interface Enrollment {
	secret: string;
	challenge: string;
	size: number;
	path: string;
}

export function FactorCode({
	enrolling = false,
	focusOnChallenge = false,
}: {
	enrolling?: boolean;
	focusOnChallenge?: boolean;
}) {
	const field = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (focusOnChallenge) field.current?.focus();
	}, [focusOnChallenge]);
	return (
		<label className="field">
			{enrolling ? "Код из приложения" : "Код из приложения или резервный код"}
			<input
				ref={field}
				name="otp"
				required
				autoComplete="one-time-code"
				autoCapitalize="off"
				spellCheck={false}
				inputMode={enrolling ? "numeric" : "text"}
				placeholder={enrolling ? "6 цифр" : "Введите одноразовый код"}
				maxLength={64}
			/>
		</label>
	);
}

function Scan({ info }: { info: Enrollment }) {
	return (
		<div className="factor-scan">
			<svg
				viewBox={`0 0 ${info.size} ${info.size}`}
				width={210}
				height={210}
				shapeRendering="crispEdges"
				role="img"
			>
				<title>QR-код для приложения-аутентификатора</title>
				<path d={info.path} fill="#000" />
			</svg>
			<div>
				<strong>Добавьте аккаунт в приложение</strong>
				<p className="hint">
					Отсканируйте QR-код или введите ключ вручную. Для завершения настройки
					есть 10 минут.
				</p>
				<details>
					<summary>Показать ключ</summary>
					<code>{info.secret}</code>
				</details>
			</div>
		</div>
	);
}

function refreshSession() {
	window.dispatchEvent(new Event("session-expired"));
}

function RecoveryCodes({ codes }: { codes: string[] }) {
	const [copied, copy] = useState(false);
	const { run, busy, error } = useMutation();
	return (
		<Dialog title="Двухфакторная защита включена" close={refreshSession}>
			<div className="details">
				<p>
					Сохраните резервные коды в менеджере паролей. Они показываются только
					сейчас. Каждый код можно использовать один раз вместо кода из
					приложения.
				</p>
				<div className="factor-codes">
					{codes.map((code) => (
						<code key={code}>{code}</code>
					))}
				</div>
				<p className="hint">
					Другие сеансы завершены. При следующем входе дождитесь нового кода в
					приложении.
				</p>
				{error && (
					<p role="alert" className="error">
						{error}
					</p>
				)}
				<div className="footer">
					<button
						type="button"
						className="secondary"
						disabled={busy}
						onClick={() =>
							run(async () => {
								await navigator.clipboard.writeText(codes.join("\n"));
								copy(true);
							})
						}
					>
						{copied ? <Check size={16} /> : <Copy size={16} />}
						{copied ? "Скопировано" : "Скопировать"}
					</button>
					<button type="button" className="primary" onClick={refreshSession}>
						Коды сохранены
					</button>
				</div>
			</div>
		</Dialog>
	);
}

export function TwoFactor({ back }: { back: () => void }) {
	const { session } = useStore();
	const enabled = session.user.has_2fa;
	const [info, show] = useState<Enrollment>();
	const [codes, setCodes] = useState<string[]>();
	const { run, busy, error } = useMutation();

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		const password = { current_password: data.get("current_password") };
		const proof = { ...password, otp: data.get("otp") };
		run(async () => {
			if (enabled) {
				await securityAction("2fa/disable", proof);
				refreshSession();
			} else if (info) {
				const result = await securityAction<{ codes: string[] }>("2fa/enable", {
					...proof,
					challenge: info.challenge,
				});
				setCodes(result.codes);
				show(undefined);
			} else {
				show(await securityAction<Enrollment>("2fa/start", password));
			}
		});
	}

	if (codes) return <RecoveryCodes codes={codes} />;
	return (
		<Dialog title="Двухфакторная защита" close={() => !busy && back()}>
			<div className="details">
				<p className="hint">
					{enabled
						? "После отключения для входа хватит пароля. Резервные коды станут недействительными, другие сеансы завершатся."
						: "Для входа после пароля понадобится одноразовый код. Подойдут Google Authenticator и другие приложения с поддержкой TOTP. Остальные сеансы завершатся после подключения."}
				</p>
				<form className="form profile-form" onSubmit={submit}>
					<label>
						Текущий пароль
						<input
							name="current_password"
							required
							type="password"
							autoComplete="current-password"
							maxLength={256}
							readOnly={!!info}
						/>
					</label>
					{info && <Scan info={info} />}
					{(enabled || info) && <FactorCode enrolling={!enabled} />}
					{error && (
						<p role="alert" className="error">
							{error}
						</p>
					)}
					<div className="footer">
						<button
							type="button"
							className="secondary"
							disabled={busy}
							onClick={back}
						>
							Отмена
						</button>
						<button
							type="submit"
							disabled={busy}
							className={enabled ? "secondary danger" : "primary"}
						>
							{busy
								? "Подождите…"
								: enabled
									? "Отключить защиту"
									: info
										? "Включить защиту"
										: "Получить QR-код"}
						</button>
					</div>
				</form>
			</div>
		</Dialog>
	);
}
