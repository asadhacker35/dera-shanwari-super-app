import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {buildRiderSpeechText, speakRiderAddress} from '../../src/lib/riderAddressSpeech.ts';
import {counterSearchScore, rankCounterMenu} from '../../src/lib/counterQuickSearch.ts';

describe('Team L rider awaz mein pata', () => {
  it('English mein pata, naam aur sirf baqi COD bolta hai', () => {
    const text = buildRiderSpeechText({
      address: 'Main Bazaar, Seeray',
      customerName: 'Ali',
      codDuePkr: 450,
      language: 'en',
    });
    assert.match(text, /Address: Main Bazaar, Seeray/);
    assert.match(text, /Cash to collect: 450 rupees/);
  });

  it('Urdu script mein bolta hai, Roman Urdu nahi', () => {
    const text = buildRiderSpeechText({address: 'سیرے', codDuePkr: 0, language: 'ur'});
    assert.match(text, /پتہ/);
    assert.match(text, /کوئی نقد رقم باقی نہیں/);
  });

  it('pata khali ho to kuch nahi bolta, jhoota dawa nahi', () => {
    assert.equal(buildRiderSpeechText({address: '  ', language: 'en'}), '');
    assert.equal(speakRiderAddress({address: '', language: 'en'}, null), false);
  });

  it('speech engine ko ur-PK awaz aur cancel ke baad speak milta hai', () => {
    const calls: string[] = [];
    let spoken: {lang: string; rate: number; voice?: unknown} | null = null;
    const ok = speakRiderAddress(
      {address: 'Seeray', codDuePkr: 100, language: 'ur'},
      {
        cancel: () => calls.push('cancel'),
        speak: (u) => {
          calls.push('speak');
          spoken = u as typeof spoken;
        },
        getVoices: () => [{lang: 'en-US'}, {lang: 'ur-PK'}],
      },
      () => ({lang: '', rate: 1}),
    );
    assert.equal(ok, true);
    assert.deepEqual(calls, ['cancel', 'speak']);
    const spokenUtterance = spoken as {lang: string; rate: number} | null;
    assert.equal(spokenUtterance?.lang, 'ur-PK');
    assert.equal(spokenUtterance?.rate, 0.95);
  });

  it('Rider hero mein Listen button unlocked pata ke saath bandha hai', () => {
    const rider = readFileSync(new URL('../../src/components/RiderApp.tsx', import.meta.url), 'utf8');
    assert.match(rider, /data-testid="rider-listen-address"/);
    assert.match(rider, /speakRiderAddress\(\{/);
    assert.match(rider, /codDuePkr: step\.codDuePkr/);
  });
});

describe('Team L counter tez search + pasandeeda upar', () => {
  const menu = [
    {name: 'Chicken Karahi', categoryName: 'Karahi', orderCount: 2},
    {name: 'Mutton Karahi', categoryName: 'Karahi', orderCount: 50},
    {name: 'Chicken Tikka', categoryName: 'Bar B Q', orderCount: 90},
    {name: 'Doodh Patti Chai', categoryName: 'Drinks'},
  ];

  it('tez adhoori typing "ch kar" bhi Chicken Karahi dhoondti hai', () => {
    const ranked = rankCounterMenu(menu, 'ch kar');
    assert.equal(ranked[0]?.name, 'Chicken Karahi');
    assert.equal(ranked.length, 1);
  });

  it('naam ke shuru wala match category match se upar hai', () => {
    assert.ok(counterSearchScore(menu[0], 'chicken') > counterSearchScore(menu[2], 'bar'));
    const ranked = rankCounterMenu(menu, 'karahi');
    assert.equal(ranked.length, 2);
  });

  it('bina query pasandeeda zyada orderCount wala upar, baqi tartib mehfooz', () => {
    const ranked = rankCounterMenu(menu, '');
    assert.equal(ranked[0]?.name, 'Chicken Tikka');
    assert.equal(ranked[1]?.name, 'Mutton Karahi');
  });

  it('pasandeeda data na ho to asal tartib nahi badalti, farzi nahi', () => {
    const plain = [{name: 'A'}, {name: 'B'}];
    assert.deepEqual(rankCounterMenu(plain, '').map((i) => i.name), ['A', 'B']);
  });

  it('Counter filteredMenu rankCounterMenu istemal karta hai', () => {
    const counter = readFileSync(new URL('../../src/components/CounterApp.tsx', import.meta.url), 'utf8');
    assert.match(counter, /rankCounterMenu\(inCategory, searchQuery\)/);
  });
});
