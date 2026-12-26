import { useLabels } from "@/lib/language";
import { Component, type ReactNode, Suspense } from "react";

function PlainNotice() {
	const t = useLabels();
	return <p className="mt-1 text-xs text-muted-foreground">{t("Plain text only")}</p>;
}

/** Formatting is optional. A tab can outlive the build supplying a lazy renderer. */
export class FormattedReply extends Component<{ children: ReactNode; plain: ReactNode; pending?: ReactNode }> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override render() {
		const { children, plain } = this.props;
		if (this.state.failed) {
			return (
				<>
					{plain}
					<PlainNotice />
				</>
			);
		}
		return <Suspense fallback={this.props.pending ?? plain}>{children}</Suspense>;
	}
}
