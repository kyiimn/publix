import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/')({
  component: IndexPage,
});

function IndexPage(): React.ReactElement {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-bold">PaperGen - System</h1>
      <p className="text-muted-foreground">사이드바에서 메뉴를 선택하세요.</p>
    </div>
  );
}
