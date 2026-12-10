// Package progress is the Go port of src/state/progress.ts: the learner's
// progress document, validated on the way in and merged with the same
// per-question last-writer-wins rule the browser uses. Because the merge is
// commutative and idempotent, client and server can apply it in any order and
// converge on the same document.
package progress

import (
	"encoding/json"
	"errors"
	"math"
	"sort"
	"strings"
	"unicode/utf8"
)

// Limits keep one learner's document bounded (a few hundred KB at most).
const (
	NotesLimit   = 2000
	MaxQuestions = 5000
	MaxIDLength  = 120

	// Plans: a named set of topics (see Plan). Tombstones count towards MaxPlans.
	MaxPlans         = 40
	PlanNameLimit    = 60
	MaxPlanFacets    = 20
	MaxFacetIDLength = 40

	// Mock interviews: finished rounds kept per person (the newest MaxMocks).
	MaxMocks       = 30
	MaxMockItems   = 20
	MaxMockSeconds = 6 * 3600
	MaxMockRole    = 40
)

// Question is one question's progress. Field names match the TypeScript model.
type Question struct {
	Done      bool     `json:"done"`
	DoneAt    *float64 `json:"doneAt"`
	Stage     int      `json:"stage"`
	DueAt     *float64 `json:"dueAt"`
	Notes     string   `json:"notes"`
	UpdatedAt float64  `json:"updatedAt"`
}

// LastVisit is where the learner was last.
type LastVisit struct {
	SectionID  string  `json:"sectionId"`
	QuestionID *string `json:"questionId"`
	At         float64 `json:"at"`
}

// Plan is a named set of topics, stored as a facet selection so new topics that
// match it join by themselves. The map key is the plan's id. A deleted plan stays
// as a tombstone (Deleted, no name or facets) so the delete wins on merge.
type Plan struct {
	Name      string   `json:"name"`
	Facets    []string `json:"facets"`
	CreatedAt float64  `json:"createdAt"`
	UpdatedAt float64  `json:"updatedAt"`
	Deleted   bool     `json:"deleted"`
}

// MockItem is one question in a finished mock interview.
type MockItem struct {
	QuestionID  string `json:"questionId"`
	PaceSeconds int    `json:"paceSeconds"`
	UsedSeconds int    `json:"usedSeconds"`
	Score       int    `json:"score"`
}

// MockResult is a finished mock interview. The map key is its id. Results are written once;
// mode is "self" (rated by the learner) or "ai" (written answer with feedback).
type MockResult struct {
	Role       string     `json:"role"`
	Mode       string     `json:"mode"`
	StartedAt  float64    `json:"startedAt"`
	FinishedAt float64    `json:"finishedAt"`
	Items      []MockItem `json:"items"`
	UpdatedAt  float64    `json:"updatedAt"`
	ID         string     `json:"id"`
}

// Doc is a whole progress document.
type Doc struct {
	Version   int                   `json:"version"`
	Questions map[string]Question   `json:"questions"`
	Plans     map[string]Plan       `json:"plans"`
	Mocks     map[string]MockResult `json:"mocks"`
	LastVisit *LastVisit            `json:"lastVisit"`
}

// Empty returns a document with no progress.
func Empty() Doc {
	return Doc{Version: 1, Questions: map[string]Question{}, Plans: map[string]Plan{}, Mocks: map[string]MockResult{}}
}

// ErrInvalid means the input is not a progress document at all.
var ErrInvalid = errors.New("progress: not a version 1 progress document")

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

func finitePtr(v any) *float64 {
	f, ok := v.(float64)
	if !ok || !finite(f) {
		return nil
	}
	return &f
}

func clipNotes(s string) string {
	if utf8.RuneCountInString(s) <= NotesLimit {
		return s
	}
	runes := []rune(s)
	return string(runes[:NotesLimit])
}

// Parse validates untrusted JSON the way parseProgress does in the browser:
// a wrong envelope is an error, invalid entries are dropped, values are clamped.
func Parse(raw []byte) (Doc, error) {
	var envelope map[string]any
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return Doc{}, ErrInvalid
	}
	return FromMap(envelope)
}

// FromMap validates an already-decoded document.
func FromMap(envelope map[string]any) (Doc, error) {
	if version, _ := envelope["version"].(float64); version != 1 {
		return Doc{}, ErrInvalid
	}
	questions, ok := envelope["questions"].(map[string]any)
	if !ok {
		return Doc{}, ErrInvalid
	}
	doc := Empty()
	for id, value := range questions {
		if len(doc.Questions) >= MaxQuestions {
			break
		}
		if id == "" || len(id) > MaxIDLength {
			continue
		}
		entry, ok := value.(map[string]any)
		if !ok {
			continue
		}
		done, okDone := entry["done"].(bool)
		updatedAt, okUpdated := entry["updatedAt"].(float64)
		if !okDone || !okUpdated || !finite(updatedAt) {
			continue
		}
		stage := 0
		if s, ok := entry["stage"].(float64); ok && s >= 0 && s < 1000 {
			stage = int(math.Floor(s))
		}
		notes, _ := entry["notes"].(string)
		doc.Questions[id] = Question{
			Done:      done,
			DoneAt:    finitePtr(entry["doneAt"]),
			Stage:     stage,
			DueAt:     finitePtr(entry["dueAt"]),
			Notes:     clipNotes(notes),
			UpdatedAt: updatedAt,
		}
	}
	// Plans are optional: documents from before plans existed simply have none.
	if plans, ok := envelope["plans"].(map[string]any); ok {
		for id, value := range plans {
			if len(doc.Plans) >= MaxPlans {
				break
			}
			if plan, ok := parsePlan(id, value); ok {
				doc.Plans[id] = plan
			}
		}
	}
	// Mock interviews are optional too; keep the newest MaxMocks, like the browser does.
	if mocks, ok := envelope["mocks"].(map[string]any); ok {
		for id, value := range mocks {
			if mock, ok := parseMock(id, value); ok {
				doc.Mocks[id] = mock
			}
		}
		doc.Mocks = newestMocks(doc.Mocks)
	}
	if visit, ok := envelope["lastVisit"].(map[string]any); ok {
		section, okSection := visit["sectionId"].(string)
		at, okAt := visit["at"].(float64)
		if okSection && okAt && finite(at) && len(section) <= MaxIDLength {
			lv := &LastVisit{SectionID: section, At: at}
			if q, ok := visit["questionId"].(string); ok && len(q) <= MaxIDLength {
				lv.QuestionID = &q
			}
			doc.LastVisit = lv
		}
	}
	return doc, nil
}

func clipRunes(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	return string([]rune(s)[:limit])
}

// parsePlan validates one plan the way parsePlan does in the browser: a live plan
// needs a name, facets are de-duplicated and bounded, a tombstone drops both.
func parsePlan(id string, value any) (Plan, bool) {
	entry, ok := value.(map[string]any)
	if !ok || id == "" || len(id) > MaxIDLength {
		return Plan{}, false
	}
	updatedAt, ok := entry["updatedAt"].(float64)
	if !ok || !finite(updatedAt) {
		return Plan{}, false
	}
	createdAt := updatedAt
	if c, ok := entry["createdAt"].(float64); ok && finite(c) {
		createdAt = c
	}
	if deleted, _ := entry["deleted"].(bool); deleted {
		return Plan{Facets: []string{}, CreatedAt: createdAt, UpdatedAt: updatedAt, Deleted: true}, true
	}
	name, _ := entry["name"].(string)
	name = clipRunes(strings.Join(strings.Fields(name), " "), PlanNameLimit)
	if name == "" {
		return Plan{}, false
	}
	facets := []string{}
	seen := map[string]bool{}
	if list, ok := entry["facets"].([]any); ok {
		for _, item := range list {
			facet, ok := item.(string)
			if !ok || facet == "" || len(facet) > MaxFacetIDLength || seen[facet] || len(facets) >= MaxPlanFacets {
				continue
			}
			seen[facet] = true
			facets = append(facets, facet)
		}
	}
	return Plan{Name: name, Facets: facets, CreatedAt: createdAt, UpdatedAt: updatedAt}, true
}

func clampInt(v any, max float64) (int, bool) {
	f, ok := v.(float64)
	if !ok || !finite(f) {
		return 0, false
	}
	return int(math.Min(max, math.Max(0, math.Round(f)))), true
}

func parseMockItem(value any) (MockItem, bool) {
	entry, ok := value.(map[string]any)
	if !ok {
		return MockItem{}, false
	}
	id, _ := entry["questionId"].(string)
	pace, okPace := clampInt(entry["paceSeconds"], MaxMockSeconds)
	used, okUsed := clampInt(entry["usedSeconds"], MaxMockSeconds)
	score, okScore := clampInt(entry["score"], 100)
	if id == "" || len(id) > MaxIDLength || !okPace || !okUsed || !okScore {
		return MockItem{}, false
	}
	return MockItem{QuestionID: id, PaceSeconds: pace, UsedSeconds: used, Score: score}, true
}

// parseMock validates one mock result the way parseMock does in the browser.
func parseMock(id string, value any) (MockResult, bool) {
	entry, ok := value.(map[string]any)
	if !ok || id == "" || len(id) > MaxIDLength {
		return MockResult{}, false
	}
	role, _ := entry["role"].(string)
	mode, _ := entry["mode"].(string)
	started, okStarted := entry["startedAt"].(float64)
	finished, okFinished := entry["finishedAt"].(float64)
	list, okList := entry["items"].([]any)
	if role == "" || len(role) > MaxMockRole || (mode != "self" && mode != "ai") || !okStarted || !okFinished || !finite(started) || !finite(finished) || !okList {
		return MockResult{}, false
	}
	items := []MockItem{}
	for i, raw := range list {
		if i >= MaxMockItems {
			break
		}
		if item, ok := parseMockItem(raw); ok {
			items = append(items, item)
		}
	}
	if len(items) == 0 {
		return MockResult{}, false
	}
	updated := finished
	if u, ok := entry["updatedAt"].(float64); ok && finite(u) {
		updated = u
	}
	return MockResult{ID: id, Role: role, Mode: mode, StartedAt: started, FinishedAt: finished, Items: items, UpdatedAt: updated}, true
}

// newestMocks keeps the MaxMocks most recent results (ties by id), so every replica keeps the same ones.
func newestMocks(mocks map[string]MockResult) map[string]MockResult {
	if len(mocks) <= MaxMocks {
		return mocks
	}
	list := make([]MockResult, 0, len(mocks))
	for _, m := range mocks {
		list = append(list, m)
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].FinishedAt != list[j].FinishedAt {
			return list[i].FinishedAt > list[j].FinishedAt
		}
		return list[i].ID < list[j].ID
	})
	out := make(map[string]MockResult, MaxMocks)
	for _, m := range list[:MaxMocks] {
		out[m.ID] = m
	}
	return out
}

// Merge combines two replicas: per question the newest updatedAt wins, ties keep a.
func Merge(a, b Doc) Doc {
	out := Empty()
	for id, q := range a.Questions {
		out.Questions[id] = q
	}
	for id, incoming := range b.Questions {
		if existing, ok := out.Questions[id]; !ok || incoming.UpdatedAt > existing.UpdatedAt {
			if !ok && len(out.Questions) >= MaxQuestions {
				continue
			}
			out.Questions[id] = incoming
		}
	}
	for id, p := range a.Plans {
		out.Plans[id] = p
	}
	for id, incoming := range b.Plans {
		if existing, ok := out.Plans[id]; !ok || incoming.UpdatedAt > existing.UpdatedAt {
			if !ok && len(out.Plans) >= MaxPlans {
				continue
			}
			out.Plans[id] = incoming
		}
	}
	merged := map[string]MockResult{}
	for id, m := range a.Mocks {
		merged[id] = m
	}
	for id, incoming := range b.Mocks {
		if existing, ok := merged[id]; !ok || incoming.UpdatedAt > existing.UpdatedAt {
			merged[id] = incoming
		}
	}
	out.Mocks = newestMocks(merged)
	out.LastVisit = a.LastVisit
	if b.LastVisit != nil && (out.LastVisit == nil || b.LastVisit.At > out.LastVisit.At) {
		out.LastVisit = b.LastVisit
	}
	return out
}

// SectionOutline is the minimum a summary needs to know about the content.
type SectionOutline struct {
	ID          string
	QuestionIDs []string
}

// Summary is what admins see per learner. Notes and per-question data are never included.
type Summary struct {
	DoneCount     int            `json:"doneCount"`
	Total         int            `json:"total"`
	ByRound       map[string]int `json:"byRound"`
	DueCount      int            `json:"dueCount"`
	LastActiveAt  float64        `json:"lastActiveAt"`
	LastSectionID *string        `json:"lastSectionId"`
}

// Summarize counts progress against the current content. nowMs decides which reviews are due.
func Summarize(doc Doc, outline []SectionOutline, nowMs float64) Summary {
	s := Summary{ByRound: map[string]int{}}
	for _, section := range outline {
		done := 0
		for _, id := range section.QuestionIDs {
			s.Total++
			q, ok := doc.Questions[id]
			if !ok || !q.Done {
				continue
			}
			done++
			if q.DueAt != nil && *q.DueAt <= nowMs {
				s.DueCount++
			}
		}
		s.ByRound[section.ID] = done
		s.DoneCount += done
	}
	if doc.LastVisit != nil {
		s.LastActiveAt = doc.LastVisit.At
		section := doc.LastVisit.SectionID
		s.LastSectionID = &section
	}
	for _, q := range doc.Questions {
		s.LastActiveAt = math.Max(s.LastActiveAt, q.UpdatedAt)
	}
	return s
}
