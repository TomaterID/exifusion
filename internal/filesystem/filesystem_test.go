package filesystem

import (
	"os"
	"path/filepath"
	"testing"
)

func TestListPaginated(t *testing.T) {
	dir := t.TempDir()
	mustWrite(t, filepath.Join(dir, "a.txt"), "a")
	mustWrite(t, filepath.Join(dir, "sub", "b.txt"), "b")
	mustWrite(t, filepath.Join(dir, "sub", "c.txt"), "c")

	fs := New()
	page1, err := fs.List(dir, 0, 2)
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if page1.Done {
		t.Fatalf("expected more pages")
	}
	if len(page1.Items) != 2 {
		t.Fatalf("expected 2 items, got %d", len(page1.Items))
	}

	page2, err := fs.List(dir, page1.Next, 0)
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if !page2.Done {
		t.Fatalf("expected final page")
	}
	// WalkDir also visits the root directory itself: root + a.txt + sub +
	// sub/b.txt + sub/c.txt.
	if len(page1.Items)+len(page2.Items) != 5 {
		t.Fatalf("expected 5 total entries, got %d", len(page1.Items)+len(page2.Items))
	}
}

func TestReadWriteTextFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "report.txt")

	fs := New()
	if err := fs.WriteTextFile(path, "hello\n"); err != nil {
		t.Fatalf("WriteTextFile failed: %v", err)
	}
	got, err := fs.ReadTextFile(path)
	if err != nil {
		t.Fatalf("ReadTextFile failed: %v", err)
	}
	if got != "hello\n" {
		t.Fatalf("expected %q, got %q", "hello\n", got)
	}
}

func TestStat(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "f.txt")
	mustWrite(t, path, "x")

	fs := New()
	info, err := fs.Stat(path)
	if err != nil {
		t.Fatalf("Stat failed: %v", err)
	}
	if !info.Exists || info.IsDir || info.Size != 1 {
		t.Fatalf("unexpected stat: %+v", info)
	}

	missing, err := fs.Stat(filepath.Join(dir, "missing"))
	if err != nil {
		t.Fatalf("Stat failed for missing path: %v", err)
	}
	if missing.Exists {
		t.Fatalf("expected missing path to report Exists=false")
	}
}

func mustWrite(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write failed: %v", err)
	}
}
