FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip \
    && rm -rf /var/lib/apt/lists/*
RUN pip3 install --no-cache-dir faster-whisper onnxruntime websockets numpy
WORKDIR /app
COPY server.py test_client.py ./
ENV HF_HOME=/cache
EXPOSE 8765
CMD ["python3", "-u", "server.py"]
