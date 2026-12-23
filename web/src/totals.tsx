import { t } from "./workMessages";
import "./totals.css";

export function TotalHeading({
	label,
	total,
	prefix,
	right,
	hint = t("По всем страницам с текущими фильтрами"),
}: {
	label: string;
	total?: string;
	prefix?: string;
	right?: boolean;
	hint?: string;
}) {
	return (
		<th
			scope="col"
			className={`${right ? "right" : ""} ${total ? "total-heading" : ""}`}
			title={total ? hint : undefined}
		>
			<span>{label}</span>
			{total && (
				<strong>
					{prefix && <span>{prefix} </span>}
					{total}
				</strong>
			)}
		</th>
	);
}
