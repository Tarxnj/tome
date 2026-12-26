import { useEffect, useRef } from "react";
import type { motions } from "@tome/shared";

type Motion = (typeof motions)[number];

function highlight(distance: number) {
	return Math.exp(-distance * distance);
}

function silver(value: number) {
	return `rgb(${Math.round(value)},${Math.round(value * 1.045)},${Math.round(value * 1.12)})`;
}

// Project one ridge at a time. Fill only the strip between neighboring ridges to limit overdraw.
function draw(ctx: CanvasRenderingContext2D, phase: number, glow: boolean) {
	const { width, height } = ctx.canvas;
	const time = glow ? 0 : phase;
	const slices = Math.min(64, Math.max(22, Math.round(height / 15)));
	const segments = Math.min(144, Math.max(96, Math.round(width / 10)));
	const aspect = Math.min(1, width / height);
	const relief = 0.2 + 0.8 * aspect;
	const shift = 0.58 * Math.sin(time);
	ctx.clearRect(0, 0, width, height);
	const previous = new Float32Array(segments + 1);
	const current = new Float32Array(segments + 1);
	previous.fill(height);
	for (let i = 0; i <= slices; i++) {
		const v = i / slices;
		const z = v - 0.5;
		const scale = 1 / (1 - 0.37 * z);
		const amplitude = 0.11 + 0.05 * Math.cos(v * 5 + time);
		const level = 0.33 + z * 0.45 + 0.034 * Math.sin(time + v * 3);
		const ridge = new Path2D();
		for (let column = 0; column <= segments; column++) {
			const position = 0.5 + (column / segments - 0.5) / scale;
			const x = 0.62 + (position - 0.62) * (0.46 + 0.54 * aspect);
			const y =
				level +
				amplitude * Math.sin((x - 0.42) * 7.8 + v * 3 - shift) +
				0.062 * Math.cos(12 * x - v * 3 + time) -
				0.089 * Math.cos(7 * x + v * 5);
			const projected = (0.82 + (y * scale - 0.32) * relief) * height;
			current[column] = projected;
			ridge.lineTo((column / segments) * width, projected);
		}
		const center = 0.725 - 0.09 * Math.sin(phase) - 0.32 * z;
		const reflection = highlight((v - 0.22 - 0.2 * Math.sin(phase + 0.36)) / 0.12);
		const rim = highlight(v / 0.068);
		const fill = ctx.createLinearGradient(0, 0, width, 0);
		const edge = ctx.createLinearGradient(0, 0, width, 0);
		function stop(position: number, light: number) {
			if (position > 1) return;
			fill.addColorStop(position, silver(4 + light * 73));
			edge.addColorStop(position, silver(10 + light * 220));
		}
		stop(0, 0.052);
		stop(0.185 - 0.16 * z, 0.2 + 0.37 * highlight((v - 0.67) / 0.13));
		stop(0.375 - 0.19 * z, 0.026);
		stop(center - 0.105, 0.094);
		stop(center - 0.035, 0.36 + 0.43 * rim + 0.36 * reflection);
		stop(center, 0.5 + 0.7 * reflection + 1.04 * rim);
		stop(center + 0.045, 0.29 + 0.37 * reflection);
		stop(center + 0.14, 0.048);
		stop(1, 0.045 + 0.26 * rim);
		const face = new Path2D(ridge);
		for (let column = segments; column >= 0; column--) {
			face.lineTo((column / segments) * width, previous[column] ?? height);
		}
		previous.set(current);
		ctx.fillStyle = fill;
		ctx.fill(face);
		ctx.lineWidth = i === 0 ? 1.2 : i % 8 === 0 ? 0.88 : 0.53;
		ctx.strokeStyle = edge;
		ctx.stroke(ridge);
	}
}

export function Nocturne({ motion = "Still" }: { motion?: Motion }) {
	const ref = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = ref.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx) return;
		const reduced = matchMedia("(prefers-reduced-motion: reduce)");
		let frame = 0;
		let last = 0;
		let elapsed = 0;
		const paint = () => draw(ctx, (elapsed * Math.PI) / 22000, motion === "Glow");
		const animate = (now: number) => {
			if (now - last >= 1000 / 24) {
				elapsed += Math.min(100, now - last);
				last = now;
				paint();
			}
			frame = requestAnimationFrame(animate);
		};
		const refresh = () => {
			cancelAnimationFrame(frame);
			const { clientWidth: width, clientHeight: height } = canvas;
			if (document.hidden || !width || !height) return;
			const scale = Math.min(devicePixelRatio, 1.75, 1440 / width, 960 / height);
			canvas.width = Math.max(1, Math.round(width * scale));
			canvas.height = Math.max(1, Math.round(height * scale));
			paint();
			if (motion === "Still" || reduced.matches) return;
			last = performance.now();
			frame = requestAnimationFrame(animate);
		};
		const observer = new ResizeObserver(refresh);
		observer.observe(canvas);
		document.addEventListener("visibilitychange", refresh);
		reduced.addEventListener("change", refresh);
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			document.removeEventListener("visibilitychange", refresh);
			reduced.removeEventListener("change", refresh);
		};
	}, [motion]);
	return <canvas className="nocturne" ref={ref} />;
}
