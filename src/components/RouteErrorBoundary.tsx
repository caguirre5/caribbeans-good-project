import { Component, type ReactNode } from 'react';

export default class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <div className="route-loading" role="alert">
        <p>This page could not be loaded.</p>
        <button type="button" onClick={() => window.location.reload()}>Reload</button>
      </div>;
    }
    return this.props.children;
  }
}
