"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Library, Flame, Heart, Fingerprint, Orbit, Search, Star, ArrowLeft, ArrowRight } from "lucide-react";
import { apiRequest, isObject } from "@/lib/http";
import { fetchTrending, normalizeBook } from "@/lib/books";
import { BookCover } from "./book-cover";

const genres = [
  { label: "Fiction", subject: "fiction", icon: BookOpen }, { label: "Non-fiction", subject: "nonfiction", icon: Library },
  { label: "Fantasy", subject: "fantasy", icon: Flame }, { label: "Romance", subject: "romance", icon: Heart },
  { label: "Mystery & Thriller", subject: "mystery", icon: Fingerprint }, { label: "Sci-fi", subject: "science_fiction", icon: Orbit },
];
const PAGE_SIZE = 12;
async function searchBooks(query: string, page: number, subject?: string) {
  const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) });
  if (subject) params.set("subject", subject);
  else params.set("q", query);
  const data = await apiRequest(`/api/books/search/?${params}`);
  if (!isObject(data) || !Array.isArray(data.results)) throw new Error("The search response has an unexpected format.");
  return data.results.map(normalizeBook);
}
export function DiscoverContent({ initialQuery }: { initialQuery: string }) {
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [activeGenre, setActiveGenre] = useState<(typeof genres)[number] | null>(null);
  const [page, setPage] = useState(1);
  const router = useRouter();
  const hasSearch = Boolean(query || activeGenre);
  const books = useQuery({
    queryKey: activeGenre ? ["discover-subject", activeGenre.subject, page] : query ? ["discover-search", query, page] : ["trending"],
    queryFn: () => activeGenre ? searchBooks("", page, activeGenre.subject) : query ? searchBooks(query, page) : fetchTrending(),
    retry: false,
  });
  function search(value: string) { const next = value.trim(); setActiveGenre(null); setInput(next); setQuery(next); setPage(1); }
  function searchGenre(genre: (typeof genres)[number]) { setActiveGenre(genre); setInput(""); setQuery(""); setPage(1); }
  function submit(event: FormEvent) { event.preventDefault(); search(input); }
  return <div className="discover-page">
    <h1>Discover Books</h1>
    <section className="discover-hero" aria-labelledby="discover-intro">
      <div className="discover-hero-copy"><h2 id="discover-intro">Find your next<br />favourite book.</h2><p>Explore new releases, timeless classics, and<br className="discover-desktop-break" /> hidden gems — all in one place.</p></div>
      <form className="discover-search" onSubmit={submit} role="search" aria-label="Find books"><Search size={18} aria-hidden="true" /><input aria-label="Search books or authors" type="search" placeholder="Search for books, authors, genres…" value={input} onChange={event => setInput(event.target.value)} /><button type="submit">Search <ArrowRight size={14} aria-hidden="true" /></button></form>
    </section>
    <nav className="discover-genres" aria-label="Explore genres">{genres.map(genre => { const Icon = genre.icon; return <button type="button" key={genre.subject} aria-pressed={activeGenre?.subject === genre.subject} onClick={() => searchGenre(genre)}><span><Icon size={24} strokeWidth={1.3} aria-hidden="true" /></span>{genre.label}</button>; })}</nav>
    <section className="discover-results" aria-labelledby="discover-results-title" aria-busy={books.isFetching}>
      <header><div><h2 id="discover-results-title">{activeGenre ? `${activeGenre.label} Books` : query ? `Results for “${query}”` : "Trending Now"}</h2>{hasSearch && <p>Page {page} · {activeGenre ? "Open Library subject" : "Search across Cradle and Open Library"}</p>}</div>{hasSearch && <button type="button" className="discover-text-button" onClick={() => search("")}>Back to trending <ArrowRight size={14} /></button>}</header>
      {books.isPending ? <div className="discover-grid" role="status" aria-label="Loading books">{Array.from({ length: 5 }, (_, i) => <div className="discover-skeleton" key={i} />)}</div> : books.isError ? <div className="live-state" role="alert"><p>{books.error.message}</p><button type="button" className="button button--secondary" onClick={() => void books.refetch()}>Try again</button></div> : books.data.length === 0 ? <div className="discover-empty"><BookOpen size={32} aria-hidden="true" /><h3>{hasSearch ? "No books found this time" : "Your next favourite is on its way"}</h3><p>{activeGenre ? "Try another genre." : query ? "Try another title, author, or a broader search." : "Search for a favourite book or explore a genre above."}</p></div> : <div className="discover-grid">{books.data.map(book => <button type="button" className="discover-book" key={book.id} onClick={() => router.push(`/books/${book.id}`)} aria-label={`View ${book.title} by ${book.author}`}><BookCover book={book} /><h3>{book.title}</h3><p>{book.author}</p><div className="discover-book-meta">{book.genres[0] && <span>{book.genres[0]}</span>}{book.rating !== null && <span className="discover-rating">{book.rating.toFixed(1)} <Star size={11} fill="currentColor" aria-hidden="true" /></span>}</div></button>)}</div>}
      {hasSearch && !books.isPending && !books.isError && <nav className="discover-pagination" aria-label="Search results pages"><button type="button" className="button button--secondary" disabled={page === 1 || books.isFetching} onClick={() => setPage(value => value - 1)}><ArrowLeft size={15} /> Previous</button><span aria-live="polite">Page {page}</span><button type="button" className="button button--secondary" disabled={books.data.length < PAGE_SIZE || books.isFetching} onClick={() => setPage(value => value + 1)}>Next <ArrowRight size={15} /></button></nav>}
    </section>
  </div>;
}
