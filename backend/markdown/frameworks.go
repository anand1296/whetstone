package markdown

import (
	"fmt"
	"regexp"
	"strings"
)

// Frameworks lists the frontend framework containers an answer may use, in display order.
// Languages lists the backend language containers. An answer uses one group or the other.
// Together they mirror FRAMEWORKS and LANGUAGES in build/content/frameworks.ts.
var (
	Frameworks       = []string{"react", "angular", "vue"}
	BackendLanguages = []string{"nodejs", "java", "go", "rust"}
)

// Variants is every accepted container name.
func Variants() []string { return append(append([]string{}, Frameworks...), BackendLanguages...) }

var (
	fwOpen   = regexp.MustCompile(`^:::([a-z]+)\s*$`)
	fwClose  = regexp.MustCompile(`^:::\s*$`)
	fwFence  = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})")
	fwMarker = regexp.MustCompile(`^<!--fw:(react|angular|vue|nodejs|java|go|rust)-->$`)
)

const fwMarkerClose = "<!--/fw-->"

func isFramework(name string) bool { return contains(Variants(), name) }

func isFrontendFramework(name string) bool { return contains(Frameworks, name) }

func contains(list []string, name string) bool {
	for _, f := range list {
		if f == name {
			return true
		}
	}
	return false
}

// expandFrameworkBlocks rewrites ":::framework" containers into marker comments,
// the twin of expandFrameworkBlocks in build/content/frameworks.ts.
func expandFrameworkBlocks(source string) (string, error) {
	var out []string
	fence := ""
	open, openLine := "", 0
	sawFramework, sawLanguage := false, false
	for i, line := range strings.Split(source, "\n") {
		if m := fwFence.FindStringSubmatch(line); m != nil {
			marker := m[1]
			switch {
			case fence == "":
				fence = marker
			case marker[0] == fence[0] && len(marker) >= len(fence) && strings.TrimSpace(line) == marker:
				fence = ""
			}
			out = append(out, line)
			continue
		}
		if fence != "" {
			out = append(out, line)
			continue
		}
		if m := fwOpen.FindStringSubmatch(line); m != nil {
			name := m[1]
			if !isFramework(name) {
				return "", &Error{Message: fmt.Sprintf("line %d: unknown framework \":::%s\". Known: %s", i+1, name, strings.Join(Variants(), ", "))}
			}
			if open != "" {
				return "", &Error{Message: fmt.Sprintf("line %d: \":::%s\" inside \":::%s\" (opened on line %d); containers cannot nest", i+1, name, open, openLine)}
			}
			open, openLine = name, i+1
			if isFrontendFramework(name) {
				sawFramework = true
			} else {
				sawLanguage = true
			}
			out = append(out, "", "<!--fw:"+name+"-->", "")
			continue
		}
		if fwClose.MatchString(line) {
			if open == "" {
				return "", &Error{Message: fmt.Sprintf("line %d: \":::\" closes nothing", i+1)}
			}
			open = ""
			out = append(out, "", fwMarkerClose, "")
			continue
		}
		out = append(out, line)
	}
	if open != "" {
		return "", &Error{Message: fmt.Sprintf("\":::%s\" opened on line %d is never closed with \":::\"", open, openLine)}
	}
	if sawFramework && sawLanguage {
		return "", &Error{Message: fmt.Sprintf("an answer cannot mix framework containers (%s) with language containers (%s)", strings.Join(Frameworks, ", "), strings.Join(BackendLanguages, ", "))}
	}
	return strings.Join(out, "\n"), nil
}
