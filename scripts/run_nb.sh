#!/usr/bin/env bash
# Usage : bash run_nb.sh 01_donnees  -> construit puis exécute notebooks/01_donnees.ipynb
set -e
P=/opt/workspace/projet_taxi
mkdir -p $P/notebooks
python3 $P/scripts/build_nb.py $P/notebooks_src/$1.py $P/notebooks/$1.ipynb
cd $P/notebooks
export PYSPARK_DRIVER_PYTHON=python3
jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=3600 $1.ipynb
echo "EXECUTED $1"
