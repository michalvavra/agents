// Which models of a limit group agents may use: all of them, or those selected, one by one or by the family, which takes
// in its later models too.

import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { CheckRow, RowList, SearchField, useMessages, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { ChoiceSwitch } from "./choice-switch.tsx";
import type { PreferenceRule, UsageReport } from "./contract.ts";
import { isGroupModel, isReportProvider } from "./limit-groups.ts";
import { messages } from "./messages.ts";
import { familyOfKey, type ModelFamily, modelFamiliesOf, modelFamilyOf } from "./model-families.ts";
import { type EditPreferences, isSelectedModel } from "./model-preferences.ts";
import { matchesModelQuery } from "./model-search.ts";
import styles from "./preference-models.module.css";
import { QuietNote } from "./quiet-note.tsx";
import { formatPrice } from "./usage-format.ts";

const MODEL_PROVIDERS = { kind: ModelProvider } as const;
const PI_INFO = ["info"] as const;

/** A model of the list; without `cost` its price is unknown. */
type OfferedModel = {
	readonly model: string;
	readonly name: string;
	/** Selected before, and no longer offered. */
	readonly isGone?: true;
	readonly cost?: { readonly input: number; readonly output: number };
};

/** The models of `rule`'s limit group that a new session could use, by name; or why there are none to show. */
function useOfferedModels(rule: PreferenceRule, report: UsageReport | undefined): readonly OfferedModel[] | string {
	const { t } = useMessages(messages);
	// Pi by its own id: the list of models doesn't know it by the name every list of things takes.
	const pi = useWorkspace(PI_WORKSPACE, PI_INFO);
	const models = useSessionModels(pi.kind === "ready" ? pi.held.data.info.workspace : undefined, "new");
	const things = useThings(PI_WORKSPACE, MODEL_PROVIDERS);
	const group = report?.limitGroups.find(({ key }) => key === rule.group);
	if (pi.kind === "failed") return pi.error;
	if (pi.kind === "unavailable") return pi.why ?? t("modelsUnavailable");
	if (models.kind === "failed") return models.error;
	if (models.kind === "unavailable") return models.why;
	if (things.kind === "failed") return things.error;
	if (things.kind === "unavailable") return things.why ?? t("modelsUnavailable");
	if (models.kind !== "ready" || things.kind !== "ready") return t("loading");
	if (report === undefined || group === undefined) return [];
	const own = new Set<string>(
		things.rows.filter(({ kind }) => isReportProvider(report, kind)).map(({ thing }) => thing),
	);
	const offered = models.rows
		.filter(({ provider }) => own.has(provider))
		.flatMap((row) => row.models)
		.filter(({ model }) => isGroupModel(group, model));
	// Two sign-ins of one provider offer the same ones.
	const byId = new Map<string, OfferedModel>(offered.map((model) => [model.model, model]));
	return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Which of `rule`'s models agents may use, and the way to change it; without `edit` it is only shown. */
export function PreferenceModels({
	rule,
	report,
	edit,
}: {
	readonly rule: PreferenceRule;
	readonly report: UsageReport | undefined;
	readonly edit: EditPreferences | undefined;
}) {
	const { t } = useMessages(messages);
	const offered = useOfferedModels(rule, report);
	const { source, group, onlySelected } = rule;
	return (
		<div className={styles.models}>
			{edit === undefined ? null : (
				// One button for both ways, so that the focus stays on it.
				<Button
					className={styles.toggle}
					density="compact"
					hierarchy="tertiary"
					onClick={() => void edit({ kind: "onlySelected", source, group, on: !onlySelected })}
				>
					{t(onlySelected ? "useAllModels" : "chooseModels")}
				</Button>
			)}
			{!onlySelected ? (
				<QuietNote>{t("allModels")}</QuietNote>
			) : typeof offered === "string" ? (
				<QuietNote>{offered}</QuietNote>
			) : (
				<SelectedModels edit={edit} isPaid={report?.billing === "usage"} offered={offered} rule={rule} />
			)}
		</div>
	);
}

type ModelsProps = {
	readonly rule: PreferenceRule;
	readonly offered: readonly OfferedModel[];
	readonly isPaid: boolean;
	readonly edit: EditPreferences | undefined;
};

/** What is selected, or everything there is to select from. */
function SelectedModels(props: ModelsProps) {
	const { t } = useMessages(messages);
	const { rule, edit } = props;
	const hasSelected = rule.families.length + rule.models.length > 0;
	const [view, setView] = useState<"selected" | "all">(hasSelected || edit === undefined ? "selected" : "all");
	const gone = rule.models.filter((id) => !props.offered.some(({ model }) => model === id));
	const offered = [...props.offered, ...gone.map((id): OfferedModel => ({ model: id, name: id, isGone: true }))];
	const count = offered.filter(({ model }) => isSelectedModel(rule, model)).length;
	return (
		<>
			{edit === undefined ? null : (
				<ChoiceSwitch
					label={rule.name}
					onChoose={setView}
					options={[
						["selected", t("selectedTab", count)],
						["all", t("allTab", offered.length)],
					]}
					value={view}
				/>
			)}
			{view === "selected" ? (
				<SelectedList {...props} offered={offered} />
			) : (
				<AllModelsList {...props} offered={offered} />
			)}
		</>
	);
}

/**
 * The families and models that are selected. One let go of stays where it is, unchecked, while this list shows: nothing
 * moves under the pointer, the focus has its place, and a slip is one press to undo.
 */
function SelectedList({ rule, offered, ...rest }: ModelsProps) {
	const { t } = useMessages(messages);
	const [first] = useState(rule);
	const alone = ({ families, models }: PreferenceRule) =>
		models.filter((id) => !families.includes(modelFamilyOf(id).key));
	const families = [...new Set([...first.families, ...rule.families])];
	// Models a family stood for come out below, once it is let go of.
	const models = [...new Set([...alone(first), ...alone(rule)])];
	// One no longer offered goes from the catalog as it is let go of: here it stays what it was.
	const shown = models.map(
		(id): OfferedModel => offered.find(({ model }) => model === id) ?? { model: id, name: id, isGone: true },
	);
	if (families.length + shown.length === 0) return <QuietNote>{t("noModelsSelected")}</QuietNote>;
	return <ModelChecks {...rest} families={families.map(familyOfKey)} models={shown} rule={rule} />;
}

/** Every family and model there is, with a search. */
function AllModelsList({ rule, offered, ...rest }: ModelsProps) {
	const { t } = useMessages(messages);
	const [query, setQuery] = useState("");
	const families = modelFamiliesOf(offered.map(({ model }) => model));
	const gone = rule.families.filter((key) => !families.some((family) => family.key === key)).map(familyOfKey);
	// Of a single family "All models" says the same; one picked before has to stay, to be let go of.
	const shownFamilies = [
		...families.filter(({ key }) => families.length > 1 || rule.families.includes(key)),
		...gone,
	].filter(({ label }) => matchesModelQuery(query, [t("allOfFamily", label)]));
	const shownModels = offered.filter(({ model, name }) => matchesModelQuery(query, [name, model]));
	return (
		<>
			<SearchField
				autoFocus={false}
				clearLabel={t("clearSearch")}
				onChange={setQuery}
				placeholder={t("searchModels")}
				value={query}
			/>
			{shownFamilies.length + shownModels.length === 0 ? (
				<QuietNote>{t("noModelsFound")}</QuietNote>
			) : (
				<ModelChecks {...rest} families={shownFamilies} models={shownModels} rule={rule} />
			)}
		</>
	);
}

/** A check for each of `families` and `models`. */
function ModelChecks({
	rule,
	families,
	models,
	isPaid,
	edit,
}: Omit<ModelsProps, "offered"> & {
	readonly families: readonly ModelFamily[];
	readonly models: readonly OfferedModel[];
}) {
	const { t, locale } = useMessages(messages);
	const { source, group } = rule;
	const describe = ({ isGone, cost }: OfferedModel): string | undefined => {
		if (isGone === true) return t("notOffered");
		if (!isPaid || cost === undefined || cost.input + cost.output === 0) return undefined;
		return t("modelPrice", formatPrice(cost.input, locale), formatPrice(cost.output, locale));
	};
	return (
		<div className={styles.checks}>
			<RowList>
				{families.map(({ key, label }) => (
					<CheckRow
						checked={rule.families.includes(key)}
						description={t("familyHelp")}
						key={`family ${key}`}
						label={t("allOfFamily", label)}
						onChange={edit && ((on) => void edit({ kind: "family", source, group, family: key, on }))}
					/>
				))}
				{models.map((model) => {
					const isInFamily = rule.families.includes(modelFamilyOf(model.model).key);
					return (
						<CheckRow
							checked={isInFamily || rule.models.includes(model.model)}
							description={describe(model)}
							key={`model ${model.model}`}
							label={model.name}
							// With its whole family picked there is nothing to pick here.
							onChange={
								edit && !isInFamily
									? (on) => void edit({ kind: "model", source, group, model: model.model, on })
									: undefined
							}
						/>
					);
				})}
			</RowList>
		</div>
	);
}
