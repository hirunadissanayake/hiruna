'use client';

import { useEffect, useRef } from 'react';

const vertexShader = `
    attribute vec2 position;
    varying vec2 uv;
    void main() {
        uv = position * 0.5 + 0.5;
        gl_Position = vec4(position, 0.0, 1.0);
    }
`;

// Advect a small velocity field and a fading brush mask; no oscillating water waves.
const flowShader = `
    precision highp float;
    varying vec2 uv;
    uniform sampler2D water;
    uniform vec2 texel;
    uniform vec2 size;
    uniform vec2 pointer;
    uniform vec2 previousPointer;
    uniform float force;

    const float neutral = 128.0 / 255.0;

    vec2 curlAt(vec2 point) {
        vec2 p = point * 0.022;
        float diagonal = cos(p.x * 1.7 + p.y * 0.8);
        return vec2(-sin(p.x) * sin(p.y) + 0.4 * diagonal,
                    -cos(p.x) * cos(p.y) - 0.85 * diagonal);
    }

    void main() {
        vec4 state = texture2D(water, uv);
        vec2 velocity = (state.rg - neutral) * 40.0;
        vec2 curl = curlAt(uv * size);
        vec2 source = uv - (velocity + curl * length(velocity) * 0.25) / size;
        vec4 carried = texture2D(water, source) * 0.8;
        carried += texture2D(water, source + vec2(texel.x, 0.0)) * 0.05;
        carried += texture2D(water, source - vec2(texel.x, 0.0)) * 0.05;
        carried += texture2D(water, source + vec2(0.0, texel.y)) * 0.05;
        carried += texture2D(water, source - vec2(0.0, texel.y)) * 0.05;
        velocity = (carried.rg - neutral) * 40.0 * 0.975;
        float density = max(0.0, carried.b * 0.975 - 0.001);
        float fresh = max(0.0, carried.a * 0.8 - 0.002);

        vec2 point = uv * size;
        vec2 stroke = (pointer - previousPointer) * size;
        vec2 start = previousPointer * size - stroke * 2.0;
        vec2 brushStroke = stroke * 3.0;
        float along = clamp(dot(point - start, brushStroke) / max(dot(brushStroke, brushStroke), 0.001), 0.0, 1.0);
        vec2 offset = point - start - brushStroke * along;
        float speed = length(stroke);
        float radius = 14.0 + min(speed * 0.25, 14.0);
        float brush = exp(-dot(offset, offset) / (radius * radius)) * force;
        velocity += stroke / max(speed, 1.0) * min(speed, 35.0) * brush * 0.55;
        velocity += (vec2(-offset.y, offset.x) / radius + curl) * brush * 1.5;
        density = min(0.8, density + brush * 0.32);
        fresh = min(1.0, fresh + brush * 0.6);
        // Snap tiny velocities to rest so 8-bit rounding cannot leave a drifting trail.
        if (density < 0.005) {
            density = 0.0;
            velocity = vec2(0.0);
        }
        gl_FragColor = vec4(clamp(velocity / 40.0 + neutral, 0.0, 1.0), density, fresh);
    }
`;

const surfaceShader = `
    precision highp float;
    varying vec2 uv;
    uniform sampler2D water;
    uniform vec2 texel;

    float densityAt(vec2 point) {
        return texture2D(water, point).b;
    }
    void main() {
        vec4 state = texture2D(water, uv);
        float density = state.b;
        vec2 gradient = vec2(
            densityAt(uv + vec2(texel.x, 0.0)) - densityAt(uv - vec2(texel.x, 0.0)),
            densityAt(uv + vec2(0.0, texel.y)) - densityAt(uv - vec2(0.0, texel.y))
        );
        vec2 velocity = (state.rg - 128.0 / 255.0) * 40.0;
        // Wavelength-dependent interference restores the CD-like rainbow sheen.
        float opticalPath = 420.0 + density * 3200.0
                          + dot(velocity, vec2(60.0, -45.0))
                          + dot(gradient, vec2(-7000.0, 9000.0));
        vec3 interference = 0.5 + 0.5 * cos(6.2831853 * opticalPath / vec3(650.0, 510.0, 475.0));
        vec3 spectrum = 0.08 + 0.92 * interference;
        float tintStrength = smoothstep(0.004, 0.18, density) * 0.34;
        vec3 color = mix(vec3(1.0), spectrum, tintStrength);
        gl_FragColor = vec4(color, 1.0);
    }
`;

function createRenderer(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) return null;

    const shaders: WebGLShader[] = [];
    const programs: WebGLProgram[] = [];
    const textures: WebGLTexture[] = [];
    const framebuffers: WebGLFramebuffer[] = [];
    const buffer = gl.createBuffer();

    const dispose = () => {
        shaders.forEach(shader => gl.deleteShader(shader));
        programs.forEach(program => gl.deleteProgram(program));
        textures.forEach(texture => gl.deleteTexture(texture));
        framebuffers.forEach(framebuffer => gl.deleteFramebuffer(framebuffer));
        gl.deleteBuffer(buffer);
    };

    const createProgram = (fragment: string) => {
        const program = gl.createProgram();
        if (!program) throw new Error('Water program unavailable');
        programs.push(program);
        for (const [type, source] of [[gl.VERTEX_SHADER, vertexShader], [gl.FRAGMENT_SHADER, fragment]] as const) {
            const shader = gl.createShader(type);
            if (!shader) throw new Error('Water shader unavailable');
            shaders.push(shader);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Water shader unsupported');
            gl.attachShader(program, shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Water program unsupported');
        return program;
    };

    try {
        const flow = createProgram(flowShader);
        const surface = createProgram(surfaceShader);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.disable(gl.DITHER);
        gl.clearColor(128 / 255, 128 / 255, 0, 0);

        const uniforms = (program: WebGLProgram, names: string[]) =>
            Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program, name)]));
        const flowUniforms = uniforms(flow, ['water', 'texel', 'size', 'pointer', 'previousPointer', 'force']);
        const surfaceUniforms = uniforms(surface, ['water', 'texel']);
        let width = 1;
        let height = 1;
        let simulationWidth = 1;
        let simulationHeight = 1;
        let current = 0;

        for (let i = 0; i < 2; i++) {
            const texture = gl.createTexture();
            const framebuffer = gl.createFramebuffer();
            if (!texture || !framebuffer) throw new Error('Water buffers unavailable');
            textures.push(texture);
            framebuffers.push(framebuffer);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        }

        const useProgram = (program: WebGLProgram) => {
            gl.useProgram(program);
            const position = gl.getAttribLocation(program, 'position');
            gl.enableVertexAttribArray(position);
            gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
        };

        const render = () => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, canvas.width, canvas.height);
            useProgram(surface);
            gl.bindTexture(gl.TEXTURE_2D, textures[current]);
            gl.uniform1i(surfaceUniforms.water, 0);
            gl.uniform2f(surfaceUniforms.texel, 1 / simulationWidth, 1 / simulationHeight);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };

        return {
            resize(cssWidth: number, cssHeight: number) {
                width = cssWidth;
                height = cssHeight;
                const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
                canvas.width = Math.round(width * pixelRatio);
                canvas.height = Math.round(height * pixelRatio);
                const scale = Math.min(0.25, 512 / Math.max(width, height));
                simulationWidth = Math.max(2, Math.round(width * scale));
                simulationHeight = Math.max(2, Math.round(height * scale));
                textures.forEach((texture, index) => {
                    gl.bindTexture(gl.TEXTURE_2D, texture);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, simulationWidth, simulationHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
                    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[index]);
                    gl.clear(gl.COLOR_BUFFER_BIT);
                    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                        throw new Error('Water framebuffer unsupported');
                    }
                });
                render();
            },
            step(x: number, y: number, previousX: number, previousY: number, force: number) {
                const next = 1 - current;
                gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[next]);
                gl.viewport(0, 0, simulationWidth, simulationHeight);
                useProgram(flow);
                gl.bindTexture(gl.TEXTURE_2D, textures[current]);
                gl.uniform1i(flowUniforms.water, 0);
                gl.uniform2f(flowUniforms.texel, 1 / simulationWidth, 1 / simulationHeight);
                gl.uniform2f(flowUniforms.size, width, height);
                gl.uniform2f(flowUniforms.pointer, x / width, 1 - y / height);
                gl.uniform2f(flowUniforms.previousPointer, previousX / width, 1 - previousY / height);
                gl.uniform1f(flowUniforms.force, force);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                current = next;
            },
            render,
            dispose,
        };
    } catch {
        dispose();
        return null;
    }
}

/** Subtle cursor-driven flow, scoped to its containing section. */
export function WaterBackground() {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const section = canvas?.parentElement;
        if (!canvas || !section) return;

        const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        const pointer = window.matchMedia('(any-pointer: fine)');
        let renderer: ReturnType<typeof createRenderer> = null;
        let frame = 0;
        let visible = false;
        let lastFrame = 0;
        let lastMovement = 0;
        let x = 0;
        let y = 0;
        let previousX = 0;
        let previousY = 0;
        let hasPointer = false;
        let pendingForce = 0;

        const stop = () => {
            cancelAnimationFrame(frame);
            frame = 0;
            lastFrame = 0;
            hasPointer = false;
            pendingForce = 0;
        };

        const animate = (time: number) => {
            if (!renderer) return;
            // Fixed 60 Hz simulation keeps the fade consistent on high refresh displays.
            if (!lastFrame || time - lastFrame >= 1000 / 60 - 1) {
                const steps = lastFrame ? Math.min(3, Math.max(1, Math.round((time - lastFrame) / (1000 / 60)))) : 1;
                for (let i = 0; i < steps; i++) {
                    renderer.step(x, y, previousX, previousY, i === 0 ? pendingForce : 0);
                }
                pendingForce = 0;
                previousX = x;
                previousY = y;
                renderer.render();
                lastFrame = time;
            }
            if (time - lastMovement < 3200) frame = requestAnimationFrame(animate);
            else stop();
        };

        const resize = () => {
            stop();
            try {
                renderer?.resize(section.clientWidth, section.clientHeight);
            } catch {
                renderer?.dispose();
                renderer = null;
                canvas.style.visibility = 'hidden';
            }
        };

        const configure = () => {
            stop();
            renderer?.dispose();
            renderer = !motion.matches && pointer.matches ? createRenderer(canvas) : null;
            canvas.style.visibility = renderer ? 'visible' : 'hidden';
            resize();
        };

        const move = (event: PointerEvent) => {
            if (!renderer || !visible || document.hidden || event.pointerType === 'touch') return;
            const bounds = section.getBoundingClientRect();
            x = event.clientX - bounds.left;
            y = event.clientY - bounds.top;
            if (!hasPointer) {
                previousX = x;
                previousY = y;
                hasPointer = true;
            }
            const distance = Math.hypot(x - previousX, y - previousY);
            pendingForce = Math.min(0.8, distance * 0.045);
            lastMovement = performance.now();
            if (!frame) frame = requestAnimationFrame(animate);
        };

        const leave = () => { hasPointer = false; };
        const visibility = () => { if (document.hidden) stop(); };
        const contextLost = (event: Event) => {
            event.preventDefault();
            stop();
            renderer?.dispose();
            renderer = null;
            canvas.style.visibility = 'hidden';
        };
        const intersection = new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            if (!visible) stop();
        });
        const observer = new ResizeObserver(resize);

        configure();
        observer.observe(section);
        intersection.observe(section);
        section.addEventListener('pointermove', move, { passive: true });
        section.addEventListener('pointerleave', leave);
        section.addEventListener('pointercancel', leave);
        document.addEventListener('visibilitychange', visibility);
        motion.addEventListener('change', configure);
        pointer.addEventListener('change', configure);
        canvas.addEventListener('webglcontextlost', contextLost);
        canvas.addEventListener('webglcontextrestored', configure);

        return () => {
            stop();
            observer.disconnect();
            intersection.disconnect();
            section.removeEventListener('pointermove', move);
            section.removeEventListener('pointerleave', leave);
            section.removeEventListener('pointercancel', leave);
            document.removeEventListener('visibilitychange', visibility);
            motion.removeEventListener('change', configure);
            pointer.removeEventListener('change', configure);
            canvas.removeEventListener('webglcontextlost', contextLost);
            canvas.removeEventListener('webglcontextrestored', configure);
            renderer?.dispose();
        };
    }, []);

    return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 h-full w-full" />;
}
