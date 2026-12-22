import { Component, type ReactNode } from "react";

/** Keeps the rest of the workspace usable when a board cannot be displayed. */
export class BoardErrorBoundary extends Component<{ children: ReactNode; actions: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="workspace-empty">
      <h2>Board unavailable</h2>
      <p role="alert">This board could not be displayed: {this.state.error.message}</p>
      <p>Its stored data was not changed.</p>
      <div className="workspace-dialog-actions">{this.props.actions}</div>
    </div>;
  }
}
