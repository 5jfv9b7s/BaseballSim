import { Component, type ReactNode } from 'react';

export class Recovery extends Component<
  {
    children: ReactNode;
    context?: string;
    onFailure?: () => void;
    busy?: boolean;
    home?: () => void;
  },
  { error: string }
> {
  state = { error: '' };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) || '描画エラー' };
  }
  componentDidCatch(e: Error) {
    console.error('画面の描画に失敗', this.props.context, e);
    this.props.onFailure?.();
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="rt-recover" role="alert">
        <h2>画面を表示できませんでした</h2>
        <p>{this.props.context}</p>
        <pre>{this.state.error}</pre>
        {this.props.busy ? (
          <p>進行を止めて保存を待っています。</p>
        ) : (
          this.props.home && (
            <button
              onClick={() => {
                this.props.home?.();
                this.setState({ error: '' });
              }}
            >
              ホームを開く
            </button>
          )
        )}
        <button onClick={() => location.reload()}>再読み込みして保存から復旧</button>
        <p>再読み込みすると未保存の操作は失われます。自動保存の日時を確認してください。</p>
      </section>
    );
  }
}
