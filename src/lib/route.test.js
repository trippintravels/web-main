// Unit tests for the hash router's pure helpers: slugify, the hash → route parser
// (window.location.hash stubbed), and the href builders. The React hook (useRoute)
// and navigate() are DOM/hashchange side effects and aren't unit-tested here.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { parseHash, slugify, toDestination, toStory } from '@/lib/route.js'

afterEach(() => { vi.unstubAllGlobals() })
const atHash = (hash) => vi.stubGlobal('window', { location: { hash } })

describe('slugify', () => {
  test('lowercases and hyphenates', () => {
    expect(slugify('North Bengal')).toBe('north-bengal')
  })
  test('trims surrounding whitespace and punctuation to single hyphens', () => {
    expect(slugify('  Hello World!  ')).toBe('hello-world')
  })
  test('drops non-alphanumerics and leading/trailing hyphens', () => {
    expect(slugify('Café & Bar')).toBe('caf-bar')
  })
})

describe('parseHash', () => {
  test('empty hash is the home page', () => {
    atHash('')
    expect(parseHash()).toEqual({ page: 'home', section: null })
  })
  test('story root', () => {
    atHash('#/our-story')
    expect(parseHash()).toEqual({ page: 'story', section: null })
  })
  test('story with a section', () => {
    atHash('#/our-story/our-team')
    expect(parseHash()).toEqual({ page: 'story', section: 'our-team' })
  })
  test('destinations root with no region falls back to home', () => {
    atHash('#/destinations')
    expect(parseHash()).toEqual({ page: 'home', section: null })
  })
  test('a region page', () => {
    atHash('#/destinations/north-bengal')
    expect(parseHash()).toEqual({ page: 'region', region: 'north-bengal', section: null })
  })
  test('a zone page', () => {
    atHash('#/destinations/north-bengal/darjeeling')
    expect(parseHash()).toEqual({ page: 'zone', region: 'north-bengal', zone: 'darjeeling', section: null })
  })
  test('an unknown hash is home', () => {
    atHash('#/nonsense')
    expect(parseHash()).toEqual({ page: 'home', section: null })
  })
})

describe('href builders', () => {
  test('toStory with and without a section', () => {
    expect(toStory()).toBe('#/our-story')
    expect(toStory('our-team')).toBe('#/our-story/our-team')
  })
  test('toDestination with and without a zone', () => {
    expect(toDestination('north-bengal')).toBe('#/destinations/north-bengal')
    expect(toDestination('north-bengal', 'darjeeling')).toBe('#/destinations/north-bengal/darjeeling')
  })
})
