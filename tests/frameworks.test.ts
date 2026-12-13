import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { frameworkLabel, frameworksIn, groupOf, isFrameworkId, isLanguageId, pickFramework, pickVariant, variantLabel, variantsIn } from '../src/features/section/frameworks.ts';
import { DEFAULT_PREFS } from '../src/state/prefs.ts';

const html = '<p>shared</p><section class="fw" data-fw="vue">v</section><section class="fw" data-fw="react">r</section>';

describe('framework variants', () => {
  it('lists the frameworks an answer has, in display order', () => {
    assert.deepEqual(frameworksIn(html), ['react', 'vue']);
    assert.deepEqual(frameworksIn('<p>plain</p>'), []);
  });

  it('uses the reader choice when available, else React, else the first one', () => {
    assert.equal(pickFramework(['react', 'angular', 'vue'], 'angular'), 'angular');
    assert.equal(pickFramework(['react', 'vue'], 'angular'), 'react');
    assert.equal(pickFramework(['angular', 'vue'], 'react'), 'angular');
    assert.equal(pickFramework([], 'react'), null);
  });

  it('validates ids and has React as the default preference', () => {
    assert.ok(isFrameworkId('vue'));
    assert.ok(!isFrameworkId('svelte'));
    assert.equal(frameworkLabel('angular'), 'Angular');
    assert.equal(DEFAULT_PREFS.framework, 'react');
  });

  it('has language variants for backend answers, with Node.js as the reference', () => {
    const backend = '<p>shared</p><section class="fw" data-fw="rust">r</section><section class="fw" data-fw="nodejs">n</section><section class="fw" data-fw="go">g</section>';
    assert.equal(groupOf(backend), 'language');
    assert.equal(groupOf(html), 'framework');
    assert.equal(groupOf('<p>plain</p>'), null);
    assert.deepEqual(variantsIn(backend, 'language'), ['nodejs', 'go', 'rust']);
    assert.deepEqual(variantsIn(backend, 'framework'), []);
    assert.equal(pickVariant(['nodejs', 'go', 'rust'], 'java', 'language'), 'nodejs');
    assert.equal(pickVariant(['go', 'rust'], 'java', 'language'), 'go');
    assert.equal(pickVariant(['go', 'rust'], 'rust', 'language'), 'rust');
    assert.ok(isLanguageId('java'));
    assert.ok(!isLanguageId('react'));
    assert.equal(variantLabel('nodejs'), 'Node.js');
    assert.equal(DEFAULT_PREFS.language, 'nodejs');
  });
});
